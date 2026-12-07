import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { maliyetExceliDosyasi, maliyetExceliOlustur, sayfaAdi } from "./maliyetExceli";
import type { Ihale, UrunKalemli } from "./tipler";

const ihale = {
  id: "i",
  ad: "Belediye Tişört",
  musteri: "Örnek Belediye",
  usd_kuru: 40,
  eur_kuru: null,
  teklif_para_birimi: "TRY",
  ihracat: false,
} as unknown as Ihale;

const kalem = (o: Partial<UrunKalemli["urun_kalemleri"][number]>) => ({
  id: "k", urun_id: "u", sablon_id: null, ad: "Kalem", zorunlu: true, birim: "adet",
  kullanim: 1, birim_fiyat: 1, para_birimi: "TRY" as const, tedarikci_fiyat_id: null, sira: 0, ...o,
});

const urun: UrunKalemli = {
  id: "u", ihale_id: "i", urun_grubu: "tisort_polo", ad: "Tişört", aciklama: "Baskı ölçüsü tahmini.",
  adet: 1000, fire_orani: 5, kar_marji: 20, kdv_orani: 10, sira: 0,
  urun_kalemleri: [
    kalem({ ad: "Ana kumaş", birim: "kg", kullanim: 0.25, birim_fiyat: 400 }),
    kalem({ ad: "Etiket", kullanim: 1, birim_fiyat: 0.5, para_birimi: "USD" }),
  ],
};

async function oku(kitap: ExcelJS.Workbook) {
  const geri = new ExcelJS.Workbook();
  await geri.xlsx.load((await maliyetExceliDosyasi(kitap)) as unknown as ArrayBuffer);
  return geri;
}
const deger = (c: ExcelJS.Cell) => (c.value && typeof c.value === "object" && "result" in c.value ? c.value.result : c.value);
function etiketle(s: ExcelJS.Worksheet, etiket: string) {
  let bulunan: ExcelJS.Cell | undefined;
  s.eachRow((r) => {
    if (String(r.getCell(5).value ?? "").startsWith(etiket)) bulunan ??= r.getCell(6);
  });
  return bulunan!;
}

describe("maliyetExceliOlustur", () => {
  it("her ürün ayrı sayfada, maliyet zinciri formülle", async () => {
    const k = await oku(maliyetExceliOlustur(ihale, [urun, { ...urun, id: "u2", ad: "Tişört" }], new Date("2026-12-07")));
    expect(k.worksheets.map((s) => s.name)).toEqual(["Tişört", "Tişört (2)", "birim fiyat listesi"]);
    const s = k.getWorksheet("Tişört")!;
    expect(s.getCell("B2").value).toBe("Tişört");
    expect(s.getCell("B3").value).toBe(1000);
    expect(s.getCell("B4").value).toBe("Ana kumaş");
    expect(s.getCell("A6").value).toBe("Ana kumaş (kg)");
    expect(s.getCell("F6").value).toMatchObject({ formula: "B6*C6", result: 100 });
    // dövizli kalem: döviz × kur = fiyat
    expect(s.getCell("D7").value).toBe(0.5);
    expect(s.getCell("E7").value).toBe(40);
    expect(s.getCell("C7").value).toMatchObject({ formula: "D7*E7", result: 20 });
    expect(s.getCell("F7").numFmt).toContain("₺");

    // ham 120 → fire dahil 126 → teklif 151,2 → KDV dahil 166,32
    expect(deger(etiketle(s, "Maliyet"))).toBeCloseTo(120);
    expect(deger(etiketle(s, "Fire dahil"))).toBeCloseTo(126);
    const toplam = etiketle(s, "TOPLAM");
    expect(toplam.value).toMatchObject({ formula: expect.stringContaining("ROUND") });
    expect(deger(toplam)).toBeCloseTo(151.2);
    expect(deger(etiketle(s, "KDV dahil"))).toBeCloseTo(166.32);
    expect(deger(etiketle(s, "Toplam ("))).toBeCloseTo(151200);
    expect(s.getCell("E14").fill).toMatchObject({ fgColor: { argb: "FFFFFF00" } });

    let not = "";
    s.eachRow((r) => {
      if (String(r.getCell(1).value ?? "").startsWith("NOT:")) not = String(r.getCell(1).value);
    });
    expect(not).toBe("NOT: Baskı ölçüsü tahmini.");

    const liste = k.getWorksheet("birim fiyat listesi")!;
    expect(liste.getCell("A4").value).toBe("TİŞÖRT");
    expect(liste.getCell("C4").value).toMatchObject({ formula: `'Tişört'!${toplam.address}`, result: 151.2 });
    expect(deger(liste.getCell("D6"))).toBeCloseTo(302400);
  });

  it("yuvarlanmış fiyat teklif fiyatıdır; kâr % ondan çıkar", async () => {
    const k = await oku(maliyetExceliOlustur(ihale, [{ ...urun, yuvarlanmis_fiyat: 155, yuvarlanmis_para_birimi: "TRY" }]));
    const s = k.getWorksheet("Tişört")!;
    expect(etiketle(s, "TOPLAM").value).toBe(155);
    expect(deger(etiketle(s, "Kâr %"))).toBeCloseTo((155 / 126 - 1) * 100);
  });

  it("eksik kâr marjı işaretlenir", async () => {
    const k = await oku(maliyetExceliOlustur(ihale, [{ ...urun, kar_marji: null }]));
    const s = k.getWorksheet("Tişört")!;
    const kar = etiketle(s, "Kâr %");
    expect(s.getRow(Number(kar.row)).getCell(7).value).toBe("kâr marjı girilmedi");
  });
});

describe("sayfaAdi", () => {
  it("yasak karakterler, 31 karakter ve tekrar", () => {
    const k = new Set<string>();
    expect(sayfaAdi("Mont/Kaban: [kışlık]", k)).toBe("Mont Kaban kışlık");
    expect(sayfaAdi("a".repeat(40), k)).toHaveLength(31);
    expect(sayfaAdi("a".repeat(40), k)).toBe("a".repeat(27) + " (2)");
  });
});
