import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import logoLiga from "../../IMG/logo.png";
import {
  manualUsuarioCapitulos,
  documentacionTecnicaCapitulos,
  buildSearchIndex,
  DESTINOS_APP,
} from "../data/documentacionData";

function BloqueRenderer({ bloque }) {
  if (bloque.tipo === "parrafo") {
    return <p className="text-sm text-slate-700 leading-relaxed" dangerouslySetInnerHTML={{ __html: bloque.html }} />;
  }
  if (bloque.tipo === "callout") {
    const styles = {
      regla: "border-[#D81B60] bg-[#FFF5F8]",
      seguridad: "border-[#1B2A59] bg-[#EEF2FF]",
      consejo: "border-emerald-400 bg-[#ECFDF5]",
    };
    return (
      <div
        className={`rounded-xl border-l-4 px-4 py-3 my-4 ${styles[bloque.variante] || styles.regla}`}
      >
        <p className="text-xs font-extrabold text-[#1B2A59] mb-1">{bloque.titulo}</p>
        <div className="text-sm text-slate-700 leading-relaxed" dangerouslySetInnerHTML={{ __html: bloque.html }} />
      </div>
    );
  }
  if (bloque.tipo === "pasos") {
    return (
      <ol className="list-none space-y-3 my-4">
        {bloque.items.map((item, i) => (
          <li key={i} className="flex gap-3 text-sm text-slate-700 leading-relaxed">
            <span className="shrink-0 w-7 h-7 rounded-full bg-[#D81B60] text-white text-xs font-bold flex items-center justify-center">
              {i + 1}
            </span>
            <span dangerouslySetInnerHTML={{ __html: item.replace(/<badge>/g, '<span class="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-[#FCE7EF] text-[#D81B60] text-[11px] font-bold">').replace(/<\/badge>/g, "</span>") }} />
          </li>
        ))}
      </ol>
    );
  }
  if (bloque.tipo === "codigo" || bloque.tipo === "endpoint") {
    return <BloqueCodigo bloque={bloque} />;
  }
  if (bloque.tipo === "diagrama") {
    return (
      <div className="my-6 p-4 rounded-2xl border border-[#F2C6D4] bg-white">
        <p className="text-xs font-bold text-[#1B2A59] mb-3 uppercase tracking-wide">Flujo de datos</p>
        <div className="flex flex-col md:flex-row items-stretch gap-2 text-[11px] font-semibold text-center">
          <div className="flex-1 rounded-lg bg-[#FCE7EF] border border-[#F2C6D4] p-3 text-[#D81B60]">
            React + Vite
            <br />
            <span className="font-normal text-slate-600">Recharts · Driver.js</span>
          </div>
          <div className="hidden md:flex items-center text-slate-400">↔</div>
          <div className="flex-1 rounded-lg bg-[#EEF2FF] border border-[#CBD5E1] p-3 text-[#1B2A59]">
            FastAPI + Caché CIE-10
            <br />
            <span className="font-normal text-slate-600">JWT · openpyxl</span>
          </div>
          <div className="hidden md:flex items-center text-slate-400">↔</div>
          <div className="flex-1 rounded-lg bg-slate-100 border border-slate-300 p-3 text-slate-800">
            Oracle
            <br />
            <span className="font-normal text-slate-600">NT_* escritura · tmpbi1 lectura</span>
          </div>
        </div>
      </div>
    );
  }
  return null;
}

function BloqueCodigo({ bloque }) {
  const texto =
    bloque.tipo === "endpoint"
      ? [
          `${bloque.metodo} ${bloque.ruta}`,
          bloque.query ? `Query: ${bloque.query}` : "",
          bloque.body ? `Body: ${bloque.body}` : "",
          bloque.respuesta ? `Respuesta: ${bloque.respuesta}` : "",
          bloque.auth ? "Auth: Bearer JWT requerido" : "",
        ]
          .filter(Boolean)
          .join("\n")
      : bloque.contenido;

  const copiar = () => navigator.clipboard?.writeText(texto);

  return (
    <div className="my-4 rounded-xl border border-slate-200 overflow-hidden bg-slate-950">
      <div className="flex items-center justify-between px-3 py-2 bg-slate-900 border-b border-slate-700">
        <span className="text-[11px] font-bold text-slate-300">
          {bloque.tipo === "endpoint" ? (
            <span className="text-emerald-400 mr-2">{bloque.metodo}</span>
          ) : null}
          {bloque.titulo || bloque.ruta || "Código"}
        </span>
        <button
          type="button"
          onClick={copiar}
          className="text-[10px] font-bold text-white bg-[#D81B60] hover:bg-[#B81450] px-2 py-1 rounded cursor-pointer"
        >
          Copiar
        </button>
      </div>
      <pre className="p-3 text-[11px] text-slate-100 overflow-x-auto whitespace-pre-wrap font-mono">{texto}</pre>
    </div>
  );
}

export default function DocumentacionPage({ onVolverApp, onIrASeccionApp }) {
  const [modo, setModo] = useState("manual");
  const [capituloActivo, setCapituloActivo] = useState(manualUsuarioCapitulos[0].id);
  const [busqueda, setBusqueda] = useState("");
  const [busquedaModal, setBusquedaModal] = useState(false);
  const [headingActivo, setHeadingActivo] = useState("");
  const contenidoRef = useRef(null);
  const observerRef = useRef(null);

  const capitulos = modo === "manual" ? manualUsuarioCapitulos : documentacionTecnicaCapitulos;
  const capitulo = capitulos.find((c) => c.id === capituloActivo) || capitulos[0];
  const indiceBusqueda = useMemo(() => buildSearchIndex(), []);

  const resultadosBusqueda = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return [];
    return indiceBusqueda
      .filter((item) => item.modo === modo && (item.titulo.toLowerCase().includes(q) || item.preview.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [busqueda, indiceBusqueda, modo]);

  useEffect(() => {
    if (!capitulos.some((c) => c.id === capituloActivo)) {
      setCapituloActivo(capitulos[0].id);
    }
  }, [modo, capitulos, capituloActivo]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setBusquedaModal(true);
      }
      if (e.key === "Escape") setBusquedaModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    observerRef.current?.disconnect();
    const root = contenidoRef.current;
    if (!root) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target?.id) setHeadingActivo(visible.target.id);
      },
      { root: null, rootMargin: "-20% 0px -55% 0px", threshold: [0.1, 0.5] }
    );
    capitulo.secciones.forEach((s) => {
      const el = document.getElementById(s.id);
      if (el) obs.observe(el);
    });
    observerRef.current = obs;
    return () => obs.disconnect();
  }, [capitulo]);

  const irACapitulo = (id, modoDestino) => {
    if (modoDestino) setModo(modoDestino);
    setCapituloActivo(id);
    setBusquedaModal(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const capituloIdx = capitulos.findIndex((c) => c.id === capitulo.id);
  const prevCap = capitulos[capituloIdx - 1];
  const nextCap = capitulos[capituloIdx + 1];

  const lanzarApp = useCallback(
    (destino, conTour) => {
      if (!destino || !onIrASeccionApp) return;
      const cfg = DESTINOS_APP[destino];
      onIrASeccionApp(destino, { tour: conTour, tourType: cfg?.tour });
    },
    [onIrASeccionApp]
  );

  const destinoCapitulo = capitulo.destino;

  return (
    <div className="min-h-screen bg-[#FAFBFC] text-slate-800">
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-[#F2C6D4] shadow-sm">
        <div className="max-w-[1440px] mx-auto px-4 py-3 flex flex-wrap items-center gap-3">
          <img src={logoLiga} alt="La Liga" className="h-8 w-auto object-contain" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-extrabold text-[#1B2A59] truncate">Centro de Documentación · Nota Técnica PGP</p>
            <p className="text-[11px] text-slate-500">Fundación La Liga Ama Salvar Vidas</p>
          </div>
            <div className="flex rounded-full p-1 bg-slate-100 border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setModo("manual");
                  setCapituloActivo(manualUsuarioCapitulos[0].id);
                }}
                className={`px-3 py-1.5 text-xs font-bold rounded-full transition ${
                  modo === "manual" ? "bg-white text-[#D81B60] shadow-sm" : "text-slate-600"
                }`}
              >
                📘 Manual
              </button>
              <button
                type="button"
                onClick={() => {
                  setModo("tecnica");
                  setCapituloActivo(documentacionTecnicaCapitulos[0].id);
                }}
                className={`px-3 py-1.5 text-xs font-bold rounded-full transition ${
                  modo === "tecnica" ? "bg-white text-[#1B2A59] shadow-sm" : "text-slate-600"
                }`}
              >
                ⚙️ Técnica
              </button>
            </div>
          <button
            type="button"
            onClick={() => setBusquedaModal(true)}
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 text-xs text-slate-500 border border-slate-200 rounded-lg hover:border-[#D81B60] cursor-pointer"
          >
            Buscar… <kbd className="text-[10px] bg-slate-100 px-1 rounded">Ctrl K</kbd>
          </button>
          <button
            type="button"
            onClick={onVolverApp}
            className="px-4 py-2 text-xs font-bold text-white bg-[#D81B60] hover:bg-[#B81450] rounded-lg shadow-sm cursor-pointer"
          >
            ← Volver a la Aplicación
          </button>
        </div>
      </header>

      {busquedaModal && (
        <div
          className="fixed inset-0 z-[100] bg-black/40 flex items-start justify-center pt-24 px-4"
          onClick={() => setBusquedaModal(false)}
          onKeyDown={() => {}}
          role="presentation"
        >
          <div
            className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-[#F2C6D4] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            role="dialog"
          >
            <input
              autoFocus
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar en documentación…"
              className="w-full px-4 py-3 text-sm border-b border-slate-100 outline-none focus:ring-0"
            />
            <ul className="max-h-72 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
              {resultadosBusqueda.length === 0 ? (
                <li className="px-4 py-6 text-xs text-slate-400 text-center">Escriba palabras clave…</li>
              ) : (
                resultadosBusqueda.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setModo(r.modo);
                        irACapitulo(r.capituloId, r.modo);
                        setTimeout(() => document.getElementById(r.seccionId)?.scrollIntoView({ behavior: "smooth" }), 200);
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-[#FCE7EF]/60 cursor-pointer"
                    >
                      <p className="text-xs font-bold text-[#1B2A59]">{r.titulo}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{r.preview}</p>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      )}

      <div className="max-w-[1440px] mx-auto flex gap-6 px-4 py-8">
        <aside className="hidden lg:block w-72 shrink-0">
          <nav className="sticky top-24 space-y-1 max-h-[calc(100vh-7rem)] overflow-y-auto custom-scrollbar pr-1">
            {capitulos.map((cap) => {
              const activo = cap.id === capituloActivo;
              return (
                <button
                  key={cap.id}
                  type="button"
                  onClick={() => {
                    setCapituloActivo(cap.id);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border-l-4 transition text-xs ${
                    activo
                      ? "bg-[#FCE7EF] border-[#D81B60] text-[#1B2A59] font-bold"
                      : "border-transparent text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <span className="mr-1.5">{cap.icono}</span>
                  {cap.numero}. {cap.titulo}
                  <span className="block text-[10px] font-normal text-slate-400 mt-0.5">{cap.tiempoLectura}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <main ref={contenidoRef} className="flex-1 min-w-0 max-w-4xl">
          <article className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 md:p-8">
            <header className="mb-6 pb-4 border-b border-slate-100">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#D81B60] mb-1">
                Capítulo {capitulo.numero}
              </p>
              <h1 className="text-2xl font-extrabold text-[#1B2A59]">{capitulo.titulo}</h1>
              <p className="text-xs text-slate-500 mt-1">{capitulo.tiempoLectura} de lectura</p>
            </header>

            {capitulo.secciones.map((sec) => (
              <section key={sec.id} id={sec.id} className="mb-10 scroll-mt-28">
                <h2 className="text-lg font-bold text-[#1B2A59] mb-3">{sec.titulo}</h2>
                {sec.bloques.map((b, i) => (
                  <BloqueRenderer key={i} bloque={b} />
                ))}
                {(sec.destino || capitulo.destino) && (
                  <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => lanzarApp(sec.destino || capitulo.destino, false)}
                      className="text-xs font-bold text-[#1B2A59] bg-[#EEF2FF] hover:bg-[#E0E7FF] border border-[#C7D2FE] px-3 py-2 rounded-lg cursor-pointer"
                    >
                      Ir directamente a esta función en la app ↗
                    </button>
                    <button
                      type="button"
                      onClick={() => lanzarApp(sec.destino || capitulo.destino, true)}
                      className="text-xs font-bold text-white bg-[#D81B60] hover:bg-[#B81450] px-3 py-2 rounded-lg cursor-pointer"
                    >
                      Ver con tour guiado ✨
                    </button>
                  </div>
                )}
                {sec.destinoSecundario && (
                  <button
                    type="button"
                    onClick={() => lanzarApp(sec.destinoSecundario, false)}
                    className="mt-2 text-[11px] font-semibold text-[#D81B60] hover:underline cursor-pointer"
                  >
                    Ir al detalle paciente por paciente ↗
                  </button>
                )}
              </section>
            ))}

            {destinoCapitulo && !capitulo.secciones.some((s) => s.destino) && (
              <div className="flex flex-wrap gap-2 mt-6">
                <button
                  type="button"
                  onClick={() => lanzarApp(destinoCapitulo, false)}
                  className="text-xs font-bold text-[#1B2A59] bg-[#EEF2FF] px-3 py-2 rounded-lg cursor-pointer"
                >
                  Ir a la app ↗
                </button>
              </div>
            )}

            <footer className="flex flex-wrap justify-between gap-3 mt-10 pt-6 border-t border-slate-200">
              {prevCap ? (
                <button
                  type="button"
                  onClick={() => setCapituloActivo(prevCap.id)}
                  className="text-xs font-semibold text-slate-600 hover:text-[#D81B60] cursor-pointer"
                >
                  ← {prevCap.titulo}
                </button>
              ) : (
                <span />
              )}
              {nextCap ? (
                <button
                  type="button"
                  onClick={() => setCapituloActivo(nextCap.id)}
                  className="text-xs font-semibold text-[#D81B60] hover:underline cursor-pointer"
                >
                  Siguiente: {nextCap.titulo} →
                </button>
              ) : null}
            </footer>
          </article>
        </main>

        <aside className="hidden xl:block w-60 shrink-0">
          <div className="sticky top-24">
            <p className="text-[10px] font-extrabold uppercase text-slate-400 mb-2">En esta página</p>
            <ul className="space-y-1 text-xs">
              {capitulo.secciones.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    className={`block py-1 pl-2 border-l-2 transition ${
                      headingActivo === s.id
                        ? "border-[#D81B60] text-[#D81B60] font-bold"
                        : "border-transparent text-slate-500 hover:text-[#1B2A59]"
                    }`}
                  >
                    {s.titulo}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}