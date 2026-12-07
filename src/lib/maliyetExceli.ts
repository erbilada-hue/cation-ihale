// İç maliyet tablosunun Excel (.xlsx) karşılığı. İç Maliyet Raporu PDF'iyle aynı
// hesapları kullanır (hesaplaUrun); Excel'de değerler sayı olarak durur, böylece
// kullanıcı toplayabilir, süzebilir. Biçimler Türkçe Excel'de 1.234,56 ₺ görünür.

import * as XLSX from "xlsx";
import { hesaplaUrun, kalemTutari, kurusaYuvarla } from "./maliyet";
import { ihaleKurlari, kalemGirdisi, maliyetGirdisi, yuvarlanmisFiyat } from "./maliyetGirdisi";
import { tarihYaz } from "./format";
import { urunGrubuAdi } from "./sabitler";
import type { Ihale, SegmentSablonu, UrunKalemli } from "./tipler";

const SEMBOL = { TRY: "₺", USD: "$", EUR: "€" } as const;
const paraBicimi = (pb: keyof typeof SEMBOL = "TRY") => `#,##0.00 "${SEMBOL[pb]}"`;
const fiyatBicimi = (pb: keyof typeof SEMBOL = "TRY") => `#,##0.00## "${SEMBOL[pb]}"`;
const ADET = "#,##0";

type Hucre = string | number | null | { v: number | null; z: string };

function hucre(v: number | null | undefined, z: string): Hucre {
  // Kayan nokta kırıntıları (12,935000000002) dosyada görünmesin
  return v == null || Number.isNaN(v) ? null : { v: Math.round(v * 1e6) / 1e6, z };
}

/** Satır dizisinden sayfa kurar; {v, z} hücreleri sayı biçimiyle yazılır */
function sayfaKur(satirlar: Hucre[][], genislikler: number[]): XLSX.WorkSheet {
  const sayfa = XLSX.utils.aoa_to_sheet(
    satirlar.map((s) => s.map((h) => (h != null && typeof h === "object" ? h.v : h))),
  );
  satirlar.forEach((s, r) =>
    s.forEach((h, c) => {
      if (h != null && typeof h === "object" && h.v != null) {
        const adres = XLSX.utils.encode_cell({ r, c });
        sayfa[adres].z = h.z;
      }
    }),
  );
  sayfa["!cols"] = genislikler.map((wch) => ({ wch }));
  return sayfa;
}

export function maliyetExceliOlustur(
  ihale: Ihale,
  urunler: UrunKalemli[],
  segment: SegmentSablonu | undefined,
  tedarikciAdlari: Record<string, string> = {},
  bugun: Date = new Date(),
): XLSX.WorkBook {
  const kurlar = ihaleKurlari(ihale);
  const teklifPb = ihale.teklif_para_birimi ?? "TRY";
  const dovizli = teklifPb !== "TRY";
  const teklifKuru = dovizli ? kurlar[teklifPb] : 1;
  const hesaplar = urunler.map((u) => ({ u, h: hesaplaUrun(maliyetGirdisi(u, kurlar, teklifPb)) }));

  const kalemDovizleri = new Set(urunler.flatMap((u) => u.urun_kalemleri.map((k) => k.para_birimi)));
  if (dovizli) kalemDovizleri.add(teklifPb);
  const kurMetni = (["USD", "EUR"] as const)
    .filter((p) => kalemDovizleri.has(p))
    .map((p) => `1 ${SEMBOL[p]} = ${kurlar[p] == null ? "girilmedi" : `${kurlar[p]!.toLocaleString("tr-TR")} ₺`}`)
    .join(" · ");
  const kaynak = ihale.kaynak === "sartname" ? "Şartnameye göre" : `${segment?.ad ?? ""} segment şablonuna göre`;

  const ust: Hucre[][] = [
    ["GİZLİ — SADECE İÇ KULLANIM. Müşteriyle paylaşılmaz."],
    ["İç Maliyet Tablosu"],
    ["İhale", ihale.ad],
    ["Müşteri", ihale.musteri || "Müşteri girilmedi"],
    ["Kaynak", `${kaynak}${ihale.kaynak_dosya ? ` · ${ihale.kaynak_dosya}` : ""}`],
    ["Rapor tarihi", tarihYaz(bugun)],
    ...(kurMetni ? [["Kur", kurMetni] as Hucre[]] : []),
    ...(dovizli ? [["Teklif para birimi", teklifPb] as Hucre[]] : []),
    ...(ihale.ihracat ? [["İhracat işi", "Evet (KDV uygulanmaz)"] as Hucre[]] : []),
    [],
  ];

  // --- 1. sayfa: ürün bazında maliyet zinciri ---
  const TL = paraBicimi();
  const basliklar = [
    "Ürün",
    "Ürün grubu",
    "Adet",
    "Ham maliyet (1 adet)",
    "Fire %",
    "Fire tutarı (1 adet)",
    "Fire dahil maliyet (1 adet)",
    "Kâr %",
    "Kâr (1 adet)",
    "Teklif fiyatı KDV hariç (1 adet)",
    "KDV %",
    "KDV dahil fiyat (1 adet)",
    "Toplam ham maliyet",
    "Toplam fire dahil maliyet",
    "Toplam teklif KDV hariç",
    "Toplam KDV",
    "Toplam KDV dahil",
    "Net kâr",
    ...(dovizli ? [`Teklif fiyatı (1 adet, ${teklifPb})`] : []),
    "Not",
  ];

  const toplam = { ham: 0, fireDahil: 0, teklif: 0, kdv: 0, kdvDahil: 0, kar: 0, adet: 0 };
  let eksik = false;
  const urunSatirlari: Hucre[][] = hesaplar.map(({ u, h }) => {
    toplam.ham += h.toplam.ham;
    toplam.fireDahil += h.toplam.fireDahil ?? 0;
    toplam.teklif += h.toplam.teklif ?? 0;
    toplam.kdv += h.toplam.kdvTutari ?? 0;
    toplam.kdvDahil += h.toplam.kdvDahil ?? 0;
    toplam.kar += h.toplam.karTutari ?? 0;
    toplam.adet += u.adet;
    if (h.birim.teklif == null) eksik = true;

    const notlar: string[] = [];
    if (h.eksikKalemSayisi > 0) notlar.push(`${h.eksikKalemSayisi} kalemde kullanım veya fiyat eksik`);
    if (h.kurEksikKalemSayisi > 0) notlar.push("döviz kuru girilmedi");
    if (h.fireEksik) notlar.push("fire oranı girilmedi");
    if (h.karEksik && !h.yuvarlandi) notlar.push("kâr marjı girilmedi");
    if (h.yuvarlandi) notlar.push("teklif fiyatı yuvarlandı, kâr % gerçek marjdır");

    const dovizFiyat = dovizli
      ? (yuvarlanmisFiyat(u, teklifPb) ??
        (h.birim.teklif != null && teklifKuru ? kurusaYuvarla(h.birim.teklif / teklifKuru) : null))
      : null;
    const karYuzde = h.yuvarlandi ? h.gercekMarj : u.kar_marji;

    return [
      u.ad,
      urunGrubuAdi(u.urun_grubu),
      hucre(u.adet, ADET),
      hucre(h.birim.ham, TL),
      u.fire_orani,
      hucre(h.birim.fireTutari, TL),
      hucre(h.birim.fireDahil, TL),
      karYuzde == null ? null : Math.round(karYuzde * 100) / 100,
      hucre(h.birim.karTutari, TL),
      hucre(h.birim.teklif, TL),
      u.kdv_orani,
      hucre(h.birim.kdvDahil, TL),
      hucre(h.toplam.ham, TL),
      hucre(h.toplam.fireDahil, TL),
      hucre(h.toplam.teklif, TL),
      hucre(h.toplam.kdvTutari, TL),
      hucre(h.toplam.kdvDahil, TL),
      hucre(h.toplam.karTutari, TL),
      ...(dovizli ? [hucre(dovizFiyat, paraBicimi(teklifPb))] : []),
      notlar.join("; "),
    ];
  });

  const genelSatir: Hucre[] = [
    "İHALE GENELİ",
    "",
    hucre(toplam.adet, ADET),
    ...Array(9).fill(null),
    hucre(toplam.ham, TL),
    hucre(toplam.fireDahil, TL),
    hucre(eksik ? null : toplam.teklif, TL),
    hucre(eksik ? null : toplam.kdv, TL),
    hucre(eksik ? null : toplam.kdvDahil, TL),
    hucre(eksik ? null : toplam.kar, TL),
    ...(dovizli ? [null] : []),
    eksik ? "Bazı ürünlerde fire, kâr marjı veya kur eksik; teklif toplamları hesaplanmadı" : "",
  ];

  const ozet = sayfaKur(
    [
      ...ust,
      ["Tutarlar ₺ ve KDV hariçtir; KDV ayrı sütunda gösterilir. Hesap sırası: ham → fire dahil → teklif (kâr) → KDV dahil."],
      basliklar,
      ...urunSatirlari,
      [],
      genelSatir,
    ],
    [28, 18, 9, 14, 8, 14, 16, 8, 14, 18, 8, 16, 16, 18, 18, 14, 16, 16, ...(dovizli ? [16] : []), 40],
  );

  // --- 2. sayfa: kalem dökümü ---
  const kalemSatirlari: Hucre[][] = hesaplar.flatMap(({ u }) =>
    u.urun_kalemleri.map((k) => {
      const girdi = kalemGirdisi(k, kurlar);
      const tutar = kalemTutari(girdi);
      const eksikKalem = k.kullanim == null || k.birim_fiyat == null || girdi.kur == null;
      return [
        u.ad,
        k.ad,
        k.zorunlu ? "Zorunlu" : "Opsiyonel",
        (k.tedarikci_fiyat_id && tedarikciAdlari[k.tedarikci_fiyat_id]) || "",
        k.birim,
        k.kullanim,
        hucre(k.birim_fiyat, fiyatBicimi(k.para_birimi)),
        k.para_birimi,
        k.para_birimi === "TRY" ? null : girdi.kur ?? null,
        hucre(tutar, TL),
        hucre(tutar * u.adet, TL),
        eksikKalem ? "eksik" : "",
      ];
    }),
  );
  const kalemler = sayfaKur(
    [
      ...ust,
      [
        "Ürün",
        "Kalem",
        "Tür",
        "Tedarikçi",
        "Birim",
        "Kullanım (1 adet)",
        "Birim fiyat",
        "Para birimi",
        "Kur",
        "1 adet tutarı (₺)",
        "Toplam tutar (₺)",
        "Not",
      ],
      ...kalemSatirlari,
    ],
    [28, 30, 10, 24, 8, 14, 14, 10, 9, 16, 16, 10],
  );

  const kitap = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(kitap, ozet, "Maliyet özeti");
  XLSX.utils.book_append_sheet(kitap, kalemler, "Kalem dökümü");
  return kitap;
}

export function maliyetExceliDosyasi(kitap: XLSX.WorkBook): Buffer {
  return XLSX.write(kitap, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
