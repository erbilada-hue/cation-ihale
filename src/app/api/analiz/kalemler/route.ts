import { z } from "zod";
import { sunucuIstemcisi } from "@/lib/supabase/server";
import { KALEM_GRUBU_BOYUTU, kalemleriCikar } from "@/lib/analizSunucu";
import { URUN_GRUPLARI } from "@/lib/sabitler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Yapay zekâ birkaç ürünün kalemlerini hesaplarken bekler
export const maxDuration = 300;

const Istek = z.object({
  dosyaId: z.string().min(1),
  teslimYeri: z.string().max(500),
  urunler: z
    .array(
      z.object({
        ad: z.string().max(300),
        urun_grubu: z.enum(URUN_GRUPLARI.map((g) => g.kod) as [string, ...string[]]),
        adet: z.number().int().nullable(),
        aciklama: z.string().max(2000),
      }),
    )
    .min(1)
    .max(KALEM_GRUBU_BOYUTU),
});

/**
 * Şartname analizinin 2. aşaması: verilen ürünlerin kalemleri ve 1 adet için kullanım miktarları.
 * Sunucu işlemleri sırayla çalıştığı için bu iş ayrı adreste; tarayıcı birkaç isteği aynı anda gönderir.
 */
export async function POST(istek: Request) {
  const supabase = sunucuIstemcisi();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return Response.json({ hata: "Giriş yapmanız gerekiyor." }, { status: 401 });

  const govde = Istek.safeParse(await istek.json().catch(() => null));
  if (!govde.success) return Response.json({ hata: "İstek okunamadı." }, { status: 400 });

  try {
    return Response.json(await kalemleriCikar(supabase, govde.data));
  } catch (e) {
    console.error("Kalem analizi başarısız", e);
    return Response.json({ hata: "Kalemler hesaplanırken beklenmeyen bir hata oldu. Tekrar deneyin." });
  }
}
