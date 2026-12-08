"use client";

import { useState } from "react";
import { ihaleKopyala } from "./actions";

/** İhaleyi ürünleri ve kalemleriyle kopyalar, sonra yeni ihaleyi açar */
export function IhaleKopyalaButonu({ id, ad, gorunum = "baglanti" }: { id: string; ad: string; gorunum?: "baglanti" | "buton" }) {
  const [kopyalaniyor, setKopyalaniyor] = useState(false);
  return (
    <button
      type="button"
      disabled={kopyalaniyor}
      title="İhaleyi ürünleri, kalemleri ve fiyatlarıyla birlikte kopyala"
      className={
        gorunum === "buton"
          ? "btn-ikincil"
          : "whitespace-nowrap text-sm font-medium text-brand hover:underline disabled:text-slate-400 disabled:no-underline"
      }
      onClick={async () => {
        if (!confirm(`"${ad}" ihalesinin bir kopyası oluşturulsun mu?\n\nÜrünler, kalemler, fiyatlar ve kâr marjları kopyalanır. Teklifler, sonuç ve dosyalar kopyalanmaz.`)) return;
        setKopyalaniyor(true);
        const s = await ihaleKopyala(id);
        if (s?.hata) {
          alert(s.hata);
          setKopyalaniyor(false);
        }
      }}
    >
      {kopyalaniyor ? "Kopyalanıyor…" : "Kopyala"}
    </button>
  );
}
