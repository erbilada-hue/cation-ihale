import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { maliyetExceliDosyasi, maliyetExceliOlustur } from "./maliyetExceli";
import type { Ihale, UrunKalemli } from "./tipler";

const ihale = {
  id: "i",
  ad: "Belediye Tişört",
  musteri: "Örnek Belediye",
  kaynak: "sartname",
  kaynak_dosya: "sartname.pdf",
  segment: null,
  usd_kuru: 40,
  eur_kuru: null,
  teklif_para_birimi: "TRY",
  ihracat: false,
} as unknown as Ihale;

const urun: UrunKalemli = {
  id: "u",
  ihale_id: "i",
  urun_grubu: "tisort_polo",
  ad: "Tişört",
  aciklama: "",
  adet: 1000,
  fire_orani: 5,
  kar_marji: 20,
  kdv_orani: 10,
  sira: 0,
  urun_kalemleri: [
    { id: "k1", urun_id: "u", sablon_id: null, ad: "Ana kumaş", zorunlu: true, birim: "kg", kullanim: 0.25, birim_fiyat: 400, para_birimi: "TRY", tedarikci_fiyat_id: "f1", sira: 0 },
    { id: "k2", urun_id: "u", sablon_id: null, ad: "Etiket", zorunlu: true, birim: "adet", kullanim: 1, birim_fiyat: 0.5, para_birimi: "USD", tedarikci_fiyat_id: null, sira: 1 },
  ],
};

function oku(kitap: XLSX.WorkBook) {
  const geri = XLSX.read(maliyetExceliDosyasi(kitap), { type: "buffer", cellNF: true });
  const satirlar = (ad: string) => XLSX.utils.sheet_to_json<unknown[]>(geri.Sheets[ad], { header: 1, defval: null });
  return { geri, satirlar };
}

describe("maliyetExceliOlustur", () => {
  it("maliyet zinciri ve kalem dökümü", () => {
    const { geri, satirlar } = oku(maliyetExceliOlustur(ihale, [urun], undefined, { f1: "Kumaşçı A" }, new Date("2026-12-07")));
    expect(geri.SheetNames).toEqual(["Maliyet özeti", "Kalem dökümü"]);

    const ozet = satirlar("Maliyet özeti");
    expect(String(ozet[0][0])).toContain("GİZLİ");
    const b = ozet.findIndex((s) => s[0] === "Ürün");
    const s = ozet[b + 1] as (number | string)[];
    // ham = 0,25×400 + 1×0,5×40 = 120; fire dahil 126; teklif 151,2; KDV dahil 166,32
    expect(s[3]).toBeCloseTo(120);
    expect(s[6]).toBeCloseTo(126);
    expect(s[9]).toBeCloseTo(151.2);
    expect(s[11]).toBeCloseTo(166.32);
    expect(s[14]).toBeCloseTo(151200);
    expect(s[17]).toBeCloseTo(25200);
    const genel = ozet.find((r) => r[0] === "İHALE GENELİ")!;
    expect(genel[17]).toBeCloseTo(25200);

    // ₺ biçimi hücreye yazılır
    const hucre = geri.Sheets["Maliyet özeti"][XLSX.utils.encode_cell({ r: b + 1, c: 9 })];
    expect(hucre.z).toContain("₺");

    const kalem = satirlar("Kalem dökümü");
    const kb = kalem.findIndex((r) => r[0] === "Ürün");
    expect(kalem[kb + 1]).toEqual(["Tişört", "Ana kumaş", "Zorunlu", "Kumaşçı A", "kg", 0.25, 400, "TRY", null, 100, 100000, ""]);
    expect(kalem[kb + 2][8]).toBe(40);
    expect(kalem[kb + 2][9]).toBeCloseTo(20);
  });

  it("eksik kâr marjında toplam hesaplanmaz, dövizli teklif sütunu eklenir", () => {
    const { satirlar } = oku(
      maliyetExceliOlustur({ ...ihale, teklif_para_birimi: "USD" }, [{ ...urun, kar_marji: null }], undefined),
    );
    const ozet = satirlar("Maliyet özeti");
    const b = ozet.findIndex((r) => r[0] === "Ürün");
    expect(ozet[b]).toContain("Teklif fiyatı (1 adet, USD)");
    expect(String(ozet[b + 1].at(-1))).toContain("kâr marjı girilmedi");
    const genel = ozet.find((r) => r[0] === "İHALE GENELİ")!;
    expect(genel[14]).toBeNull();
  });
});
