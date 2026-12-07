import { sunucuIstemcisi } from "@/lib/supabase/server";
import { fiyatListesiniGetir, ihaleGetir, segmentleriGetir, urunleriGetir } from "@/lib/veri";
import { maliyetExceliDosyasi, maliyetExceliOlustur } from "@/lib/maliyetExceli";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** İhalenin iç maliyet tablosunu Excel (.xlsx) olarak indirir */
export async function GET(_istek: Request, { params }: { params: { ihaleId: string } }) {
  const supabase = sunucuIstemcisi();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Giriş yapmanız gerekiyor.", { status: 401 });

  const ihale = await ihaleGetir(supabase, params.ihaleId);
  if (!ihale) return new Response("İhale bulunamadı.", { status: 404 });
  const [urunler, segmentler, fiyatListesi] = await Promise.all([
    urunleriGetir(supabase, ihale.id),
    segmentleriGetir(supabase),
    fiyatListesiniGetir(supabase),
  ]);
  const tedarikciAdlari = Object.fromEntries(fiyatListesi.map((f) => [f.id, f.tedarikci_adi]));

  try {
    const dosya = maliyetExceliDosyasi(
      maliyetExceliOlustur(ihale, urunler, segmentler.find((s) => s.segment === ihale.segment), tedarikciAdlari),
    );
    const ad = `Ic-Maliyet-${ihale.ad}.xlsx`;
    const ascii = ad.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "");
    return new Response(new Uint8Array(dosya), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(ad)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("Excel oluşturulamadı", e);
    return new Response("Excel dosyası oluşturulamadı. Sayfayı yenileyip tekrar deneyin.", { status: 500 });
  }
}
