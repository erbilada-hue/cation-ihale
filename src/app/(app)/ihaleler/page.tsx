import Link from "next/link";
import { sunucuIstemcisi } from "@/lib/supabase/server";
import { asamaAdi } from "@/lib/sabitler";
import { tarihYaz } from "@/lib/format";
import type { Ihale } from "@/lib/tipler";
import { aramaEslesir } from "@/lib/arama";
import AramaKutusu from "@/components/AramaKutusu";
import { MusteriSuzgeci } from "@/components/MusteriSuzgeci";
import { IhaleKopyalaButonu } from "./IhaleKopyalaButonu";

export const dynamic = "force-dynamic";

const DURUMLAR = [
  { kod: "", ad: "Tümü" },
  { kod: "aktif", ad: "Aktif" },
  { kod: "bekleyen", ad: "Teklif verildi, sonuç bekleniyor" },
  { kod: "olumlu", ad: "Olumlu" },
  { kod: "olumsuz", ad: "Olumsuz" },
] as const;

type Satir = Ihale & {
  ihale_urunleri: { ad: string; aciklama: string | null; urun_kalemleri: { ad: string }[] }[];
  teklifler: { count: number }[];
};

const aktifMi = (i: Satir) => i.sonuc == null && ["ihale", "maliyet", "teklif"].includes(i.asama);
const SUZGECLER: Record<string, (i: Satir) => boolean> = {
  aktif: aktifMi,
  bekleyen: (i) => aktifMi(i) && (i.teklifler?.[0]?.count ?? 0) > 0,
  olumlu: (i) => i.sonuc === "olumlu",
  olumsuz: (i) => i.sonuc === "olumsuz",
};

export default async function IhalelerSayfasi({ searchParams }: { searchParams: { durum?: string; ara?: string; musteri?: string } }) {
  const supabase = sunucuIstemcisi();
  const { data } = await supabase
    .from("ihaleler")
    .select("*, ihale_urunleri(ad, aciklama, urun_kalemleri(ad)), teklifler(count)")
    .order("created_at", { ascending: false });
  const hepsi = (data ?? []) as Satir[];
  // Arama: ihale adı, müşteri, marka, yetkili, teslim yeri, termin, notlar, ürünler ve kalemler
  const ara = searchParams.ara ?? "";
  const musteri = searchParams.musteri ?? "";
  // Müşteri listesi: ihalesi olan müşteriler, alfabetik, ihale sayısıyla
  const musteriSayilari = new Map<string, number>();
  for (const i of hepsi) {
    const ad = (i.musteri ?? "").trim();
    if (ad) musteriSayilari.set(ad, (musteriSayilari.get(ad) ?? 0) + 1);
  }
  const musteriler = Array.from(musteriSayilari, ([ad, sayi]) => ({ ad, sayi })).sort((a, b) => a.ad.localeCompare(b.ad, "tr"));
  const tumu = hepsi.filter((i) =>
    (!musteri || (i.musteri ?? "").trim() === musteri) &&
    aramaEslesir(
      [
        i.ad,
        i.musteri,
        i.marka,
        i.yetkili,
        i.teslim_yeri,
        i.termin,
        i.notlar,
        i.kaynak_dosya,
        asamaAdi(i.asama),
        ...(i.ihale_urunleri ?? []).flatMap((u) => [u.ad, u.aciklama, ...(u.urun_kalemleri ?? []).map((k) => k.ad)]),
      ],
      ara,
    ),
  );
  const durum = searchParams.durum && SUZGECLER[searchParams.durum] ? searchParams.durum : "";
  const ihaleler = durum ? tumu.filter(SUZGECLER[durum]) : tumu;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-brand-dark">İhaleler</h1>
          <p className="text-sm text-slate-500">Tüm ihaleler ve bulundukları aşama</p>
        </div>
        <div className="flex gap-2">
          <Link href="/raporlar" className="btn-ikincil">
            Kazanılan işler raporu
          </Link>
          <Link href="/ihaleler/yeni" className="btn-birincil">
            + Yeni İhale
          </Link>
        </div>
      </div>

      {hepsi.length > 0 && (
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <AramaKutusu etiket="İhale ara" ipucu="İhale, müşteri, marka, ürün, kalem ara…" />
          {musteriler.length > 0 && <MusteriSuzgeci musteriler={musteriler} />}
          {(ara || musteri) && (
            <Link href={`/ihaleler${aramaAdresi(searchParams.durum ?? "", "", "")}`} className="text-sm text-brand hover:underline">
              Temizle
            </Link>
          )}
        </div>
      )}

      {tumu.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {DURUMLAR.map((d) => (
            <Link
              key={d.kod}
              href={`/ihaleler${aramaAdresi(d.kod, ara, musteri)}`}
              className={`rounded-full border px-3 py-1.5 text-sm ${
                durum === d.kod ? "border-brand bg-brand text-white" : "border-cizgi bg-white text-slate-600 hover:border-brand hover:text-brand"
              }`}
            >
              {d.ad} <span className="opacity-70">{d.kod ? tumu.filter(SUZGECLER[d.kod]).length : tumu.length}</span>
            </Link>
          ))}
        </div>
      )}

      {hepsi.length === 0 ? (
        <div className="kart p-6 sm:p-10 text-center">
          <p className="text-slate-600">Henüz ihale yok.</p>
          <Link href="/ihaleler/yeni" className="btn-birincil mt-4">
            İlk ihaleyi oluştur
          </Link>
        </div>
      ) : ihaleler.length === 0 ? (
        <div className="kart p-6 sm:p-10 text-center text-slate-500">
          {ara || musteri ? "Aramaya uyan ihale yok." : "Bu durumda ihale yok."}
        </div>
      ) : (
        <div className="kart overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-cizgi bg-zemin text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">İhale</th>
                <th className="hidden px-4 py-3 font-medium sm:table-cell">Müşteri</th>
                <th className="hidden px-4 py-3 font-medium sm:table-cell">Son teklif tarihi</th>
                <th className="hidden px-4 py-3 text-right font-medium sm:table-cell">Ürün</th>
                <th className="px-4 py-3 font-medium">Aşama</th>
                <th className="hidden px-4 py-3 font-medium sm:table-cell">Sonuç</th>
                <th className="px-4 py-3 text-right font-medium">İşlem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cizgi">
              {ihaleler.map((i) => (
                <tr key={i.id} className="hover:bg-zemin/60">
                  <td className="px-4 py-3">
                    <Link href={`/ihaleler/${i.id}`} className="font-medium text-brand-dark hover:text-brand">
                      {i.ad}
                    </Link>
                    <div className="mt-0.5 text-xs text-slate-500 sm:hidden">
                      {[i.musteri, i.son_teklif_tarihi && `Son teklif ${tarihYaz(i.son_teklif_tarihi)}`].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">
                    {i.musteri_id ? (
                      <Link href={`/musteriler/${i.musteri_id}`} className="hover:text-brand">
                        {i.musteri}
                      </Link>
                    ) : (
                      i.musteri || "—"
                    )}
                    {i.marka && <span className="text-slate-400"> · {i.marka}</span>}
                  </td>
                  <td className="rakam hidden px-4 py-3 text-slate-600 sm:table-cell">{tarihYaz(i.son_teklif_tarihi)}</td>
                  <td className="rakam hidden px-4 py-3 text-right sm:table-cell">{i.ihale_urunleri?.length ?? 0}</td>
                  <td className="px-4 py-3">
                    <span className="rozet bg-brand-soft text-brand">{asamaAdi(i.asama)}</span>
                    {i.sonuc && (
                      <div className="mt-1 sm:hidden">
                        {i.sonuc === "olumlu" ? (
                          <span className="rozet bg-green-100 text-green-800">✓ Olumlu</span>
                        ) : (
                          <span className="rozet bg-red-100 text-red-800">✗ Olumsuz</span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    {i.sonuc === "olumlu" ? (
                      <span className="rozet bg-green-100 text-green-800">✓ Olumlu</span>
                    ) : i.sonuc === "olumsuz" ? (
                      <span className="rozet bg-red-100 text-red-800">✗ Olumsuz</span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-4">
                      <IhaleKopyalaButonu id={i.id} ad={i.ad} />
                      {(i.ihale_urunleri?.length ?? 0) > 0 ? (
                        <a
                          href={`/api/excel/maliyet/${i.id}`}
                          className="whitespace-nowrap text-sm font-medium text-brand hover:underline"
                          title="Ürünlerin maliyet dosyasını Excel olarak indir"
                        >
                          Excel ↓
                        </a>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Durum sekmesine geçerken yazılan arama korunur */
function aramaAdresi(durum: string, ara: string, musteri: string): string {
  const p = new URLSearchParams();
  if (durum) p.set("durum", durum);
  if (ara) p.set("ara", ara);
  if (musteri) p.set("musteri", musteri);
  return p.toString() ? `?${p}` : "";
}
