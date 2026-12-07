import { sunucuIstemcisi } from "@/lib/supabase/server";
import { ihaleGetir, urunleriGetir } from "@/lib/veri";
import { maliyetExceliDosyasi, maliyetExceliOlustur } from "@/lib/maliyetExceli";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** İhalenin ürün maliyet dosyasını Excel (.xlsx) olarak indirir: her ürün ayrı sayfada */
export async function GET(_istek: Request, { params }: { params: { ihaleId: string } }) {
  const supabase = sunucuIstemcisi();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Giriş yapmanız gerekiyor.", { status: 401 });

  const ihale = await ihaleGetir(supabase, params.ihaleId);
  if (!ihale) return new Response("İhale bulunamadı.", { status: 404 });
  const urunler = await urunleriGetir(supabase, ihale.id);
  if (urunler.length === 0) return new Response("Bu ihalede henüz ürün yok.", { status: 400 });

  try {
    const dosya = await maliyetExceliDosyasi(maliyetExceliOlustur(ihale, urunler));
    const ad = `${ihale.ad} - maliyet.xlsx`;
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
