// Şartname analizinin sunucu tarafı: dosyayı hazırlar, yapay zekâya iki aşamada sorar.
// Hem sunucu işlemi (ürün listesi) hem /api/analiz/kalemler (ürün kalemleri) buradan çağırır.

import type { BetaContentBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { sunucuIstemcisi } from "@/lib/supabase/server";
import { firmaAyarlariGetir, kalemSablonlariniGetir, ogrenilenIhaleler } from "@/lib/veri";
import { SARTNAME_KLASORU } from "@/lib/dosya";
import { belgeyiHazirlaAsync } from "@/lib/belgeMetni";
import { yapilandirilmisOku, type AiSonucu } from "@/lib/ai";
import {
  ANALIZ_SISTEM_ISTEMI,
  KalemSemasi,
  UrunListesiSemasi,
  analiziEslestir,
  kalemIstemi,
  kalemleriEslestir,
  urunListesiIstemi,
  type AnalizKalemi,
  type AnalizSonucu,
  type GecmisUrun,
  type KalemIstegiUrunu,
} from "@/lib/sartnameAnalizi";
import type { IhaleDosyasi } from "@/lib/tipler";

type Supabase = ReturnType<typeof sunucuIstemcisi>;

/**
 * Yapay zekâ isteğinin en uzun süresi. Sunucu fonksiyonu 300 sn'de kesilir; dosyayı indirip okumaya pay bırakılır
 * ki süre dolarsa kullanıcı "bağlantı koptu" yerine anlaşılır bir mesaj görsün.
 */
const AI_ZAMAN_ASIMI = 270_000;

/** Tek istekte kalemleri hesaplanan en fazla ürün */
export const KALEM_GRUBU_BOYUTU = 3;

/**
 * Teklif verilmiş veya kazanılmış ihalelerdeki ürünler ve kalem miktarları (kazanılanlar ve en yeniler önce).
 * Kullanıcının düzeltip onayladığı gerçek miktarlar olduğu için analize örnek olarak verilir.
 */
async function gecmisUrunleriGetir(supabase: Supabase, haricIhaleId: string): Promise<GecmisUrun[]> {
  const ihaleler = await ogrenilenIhaleler(supabase, haricIhaleId);
  if (ihaleler.length === 0) return [];
  const { data } = await supabase
    .from("ihale_urunleri")
    .select("ihale_id, urun_grubu, ad, aciklama, urun_kalemleri(ad, birim, kullanim, sira)")
    .in(
      "ihale_id",
      ihaleler.map((i) => i.id),
    );
  const sira = new Map(ihaleler.map((ih, i) => [ih.id, i]));
  const kazanilan = new Set(ihaleler.filter((i) => i.kazanildi).map((i) => i.id));
  return (data ?? [])
    .sort((a, b) => (sira.get(a.ihale_id) ?? 0) - (sira.get(b.ihale_id) ?? 0))
    .map((u) => ({
      urun_grubu: u.urun_grubu,
      ad: u.ad,
      aciklama: (u.aciklama ?? "").slice(0, 160),
      kazanildi: kazanilan.has(u.ihale_id),
      kalemler: [...((u.urun_kalemleri ?? []) as { ad: string; birim: string; kullanim: number | string | null; sira: number }[])]
        .sort((a, b) => a.sira - b.sira)
        .map((k) => ({ ad: k.ad, birim: k.birim, kullanim: k.kullanim == null ? null : Number(k.kullanim) })),
    }));
}

/**
 * Dosyayı depodan indirip yapay zekâya verilecek içeriğe çevirir. Belge iki aşamada da aynı olduğu için
 * önbelleğe işaretlenir; sonraki istekler belgeyi daha hızlı ve ucuz okur.
 */
async function analizBelgesi(supabase: Supabase, dosyaId: string): Promise<AiSonucu<{ dosya: IhaleDosyasi; belge: BetaContentBlockParam }>> {
  const { data } = await supabase.from("ihale_dosyalari").select("*").eq("id", dosyaId).maybeSingle();
  const dosya = data as IhaleDosyasi | null;
  if (!dosya) return { hata: "Dosya bulunamadı." };
  const { data: blob, error } = await supabase.storage.from(SARTNAME_KLASORU).download(dosya.yol);
  if (error || !blob) return { hata: "Dosya indirilemedi: " + (error?.message ?? "") };
  const hazir = await belgeyiHazirlaAsync(Buffer.from(await blob.arrayBuffer()), dosya.dosya_adi);
  if (hazir.hata !== undefined) return { hata: hazir.hata };
  const b = hazir.icerik;
  const onbellek = { type: "ephemeral" as const };
  const belge: BetaContentBlockParam =
    b.tur === "pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b.base64 }, title: dosya.dosya_adi, cache_control: onbellek }
      : b.tur === "gorsel"
        ? { type: "image", source: { type: "base64", media_type: b.mediaType, data: b.base64 }, cache_control: onbellek }
        : { type: "document", source: { type: "text", media_type: "text/plain", data: b.metin }, title: dosya.dosya_adi, cache_control: onbellek };
  return { veri: { dosya, belge } };
}

/** 1. aşama: dosya türü, ürünler (kütüphane varsayılan kalemleriyle), ihale bilgileri, uyarılar */
export async function urunListesiCikar(supabase: Supabase, dosyaId: string): Promise<AiSonucu<AnalizSonucu & { dosyaAdi: string }>> {
  const [hazir, sablonlar] = await Promise.all([analizBelgesi(supabase, dosyaId), kalemSablonlariniGetir(supabase)]);
  if (hazir.hata !== undefined) return { hata: hazir.hata };
  const { dosya, belge } = hazir.veri;
  const s = await yapilandirilmisOku({
    sistem: ANALIZ_SISTEM_ISTEMI,
    icerik: [belge, { type: "text", text: urunListesiIstemi(dosya.dosya_adi) }],
    sema: UrunListesiSemasi,
    efor: "low",
    zamanAsimi: AI_ZAMAN_ASIMI,
  });
  if (s.hata !== undefined) return { hata: s.hata };
  const sonuc = analiziEslestir(s.veri, sablonlar);
  if (sonuc.urunler.length === 0) {
    return { hata: "Dosyada ürün bulunamadı. Ürünleri elle ekleyebilirsiniz." };
  }
  return { veri: { ...sonuc, dosyaAdi: dosya.dosya_adi } };
}

/** 2. aşama: birkaç ürünün kalemleri ve 1 adet için kullanım miktarları; atlanan ürünün yerinde null */
export async function kalemleriCikar(
  supabase: Supabase,
  girdi: { dosyaId: string; teslimYeri: string; urunler: KalemIstegiUrunu[] },
): Promise<AiSonucu<(AnalizKalemi[] | null)[]>> {
  const hazir = await analizBelgesi(supabase, girdi.dosyaId);
  if (hazir.hata !== undefined) return { hata: hazir.hata };
  const { dosya, belge } = hazir.veri;
  const [sablonlar, firma, gecmis] = await Promise.all([
    kalemSablonlariniGetir(supabase),
    firmaAyarlariGetir(supabase),
    gecmisUrunleriGetir(supabase, dosya.ihale_id),
  ]);
  const s = await yapilandirilmisOku({
    sistem: ANALIZ_SISTEM_ISTEMI,
    icerik: [
      belge,
      {
        type: "text",
        text: kalemIstemi({ urunler: girdi.urunler, sablonlar, gecmis, firmaAdresi: firma?.adres ?? "", teslimYeri: girdi.teslimYeri }),
      },
    ],
    sema: KalemSemasi,
    efor: "low",
    zamanAsimi: AI_ZAMAN_ASIMI,
  });
  if (s.hata !== undefined) return { hata: s.hata };
  return { veri: kalemleriEslestir(s.veri, girdi.urunler, sablonlar) };
}
