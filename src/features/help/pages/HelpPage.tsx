import { useMemo, useState } from 'react';
import {
  ChevronDown,
  FileText,
  LifeBuoy,
  Mail,
  MessageCircleQuestion,
  Scale,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import SupportModal from '@/features/help/components/SupportModal';
import { FAQ_TOPICS, filterFaq } from '@/features/help/faq';
import {
  SettingsGroup,
  SettingsHeader,
  SettingsLinkRow,
  SettingsRow,
} from '@/features/settings/components/SettingsList';
import { LEGAL_COPY, LEGAL_LINKS } from '@/shared/constants';

/** With this many answers or fewer, a search shows them open. */
const OPEN_RESULTS_LIMIT = 3;

const HelpPage = () => {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [isSupportOpen, setIsSupportOpen] = useState(false);

  const topics = useMemo(() => filterFaq(FAQ_TOPICS, query), [query]);
  const resultCount = topics.reduce((count, topic) => count + topic.items.length, 0);
  const isSearching = query.trim().length > 0;
  const opensAll = isSearching && resultCount <= OPEN_RESULTS_LIMIT;

  const toggleItem = (id: string) => {
    setOpenId((prev) => (prev === id ? null : id));
  };

  const scrollToTopic = (id: string) => {
    document.getElementById(`faq-${id}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <div className="mx-auto max-w-2xl pb-24 fade-in">
        <SettingsHeader
          title="Centro de ayuda"
          subtitle="Respuestas rápidas para dudas comunes"
          onBack={() => navigate(-1)}
        />

        <div className="space-y-8">
          <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 transition-colors focus-within:border-brand-gold/50">
            <Search size={17} className="shrink-0 text-neutral-500" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Busca tu duda: contraseña, reportar, fotos…"
              aria-label="Buscar en la ayuda"
              className="w-full bg-transparent text-[15px] text-white placeholder:text-neutral-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Borrar búsqueda"
                className="shrink-0 rounded-full p-1 text-neutral-500 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <X size={15} />
              </button>
            )}
          </div>

          {!isSearching && (
            <nav aria-label="Temas" className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
              {FAQ_TOPICS.map(({ id, title, icon: Icon, items }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => scrollToTopic(id)}
                  className="flex flex-col items-start gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 text-left transition-colors hover:border-white/[0.12] hover:bg-white/[0.04]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-gold/10 text-brand-gold">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block text-[15px] font-medium text-white">{title}</span>
                    <span className="block text-xs text-neutral-500">
                      {items.length === 1 ? '1 pregunta' : `${items.length} preguntas`}
                    </span>
                  </span>
                </button>
              ))}
            </nav>
          )}

          {topics.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-6 py-10 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-gold/10 text-brand-gold">
                <MessageCircleQuestion size={20} aria-hidden="true" />
              </span>
              <p className="text-[15px] font-medium text-white">
                No encontramos resultados para “{query.trim()}”.
              </p>
              <p className="text-sm text-neutral-500">
                Prueba con otra palabra o escríbenos y revisamos tu caso.
              </p>
              <button
                type="button"
                onClick={() => setIsSupportOpen(true)}
                className="mt-1 rounded-full bg-brand-gold px-5 py-2 text-sm font-semibold text-black transition-colors hover:bg-amber-400"
              >
                Contactar soporte
              </button>
            </div>
          ) : (
            topics.map(({ id, title, items }) => (
              <section key={id} id={`faq-${id}`} className="scroll-mt-24">
                <h2 className="mb-2 px-1 text-xs font-medium uppercase tracking-wider text-neutral-500">
                  {title}
                </h2>
                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.06] bg-white/[0.02]">
                  {items.map((item) => {
                    const isOpen = opensAll || openId === item.id;
                    const panelId = `faq-answer-${item.id}`;
                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          onClick={() => toggleItem(item.id)}
                          aria-expanded={isOpen}
                          aria-controls={panelId}
                          className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03]"
                        >
                          <span className="text-[15px] text-white">{item.question}</span>
                          <ChevronDown
                            size={17}
                            aria-hidden="true"
                            className={`shrink-0 text-neutral-500 transition-transform ${isOpen ? 'rotate-180 text-brand-gold' : ''}`}
                          />
                        </button>
                        {isOpen && (
                          <div
                            id={panelId}
                            className="px-4 pb-4 text-sm leading-relaxed text-neutral-400"
                          >
                            {item.answer}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}

          {topics.length > 0 && (
            <section className="relative overflow-hidden rounded-2xl border border-brand-gold/20 bg-gradient-to-br from-brand-gold/[0.12] via-white/[0.02] to-transparent p-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-start gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-gold/15 text-brand-gold">
                    <LifeBuoy size={20} aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="font-display text-xl text-white">
                      ¿No encontraste tu respuesta?
                    </h2>
                    <p className="text-sm text-neutral-400">
                      Contacta a soporte y revisamos tu caso.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSupportOpen(true)}
                  className="rounded-full bg-brand-gold px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-amber-400"
                >
                  Contactar soporte
                </button>
              </div>
            </section>
          )}

          <SettingsGroup title="Legal">
            <SettingsRow
              icon={FileText}
              label="Política de privacidad"
              detail="Cómo usamos y protegemos tus datos"
              onClick={() => navigate('/legal/privacy')}
            />
            <SettingsRow
              icon={Scale}
              label="Términos de servicio"
              detail="Las condiciones para usar Vinctus"
              onClick={() => navigate('/legal/terms')}
            />
            <SettingsRow
              icon={Users}
              label="Normas de la comunidad"
              detail="Qué está permitido y cómo se modera"
              onClick={() => navigate('/legal/community-guidelines')}
            />
          </SettingsGroup>

          <SettingsGroup title="Contacto" footer={LEGAL_COPY.moderationSla}>
            <SettingsLinkRow
              icon={Mail}
              label="Escribir a soporte"
              detail={LEGAL_LINKS.supportEmail}
              href={`mailto:${LEGAL_LINKS.supportEmail}`}
            />
            <SettingsLinkRow
              icon={LifeBuoy}
              label="Centro de soporte"
              detail="Versión pública de la ayuda"
              href={LEGAL_LINKS.supportPublicUrl}
              external
            />
            <SettingsLinkRow
              icon={ShieldAlert}
              label="Reportar un problema de seguridad"
              detail={LEGAL_LINKS.securityEmail}
              href={`mailto:${LEGAL_LINKS.securityEmail}`}
              tone="danger"
            />
          </SettingsGroup>
        </div>
      </div>

      <SupportModal
        isOpen={isSupportOpen}
        onClose={() => setIsSupportOpen(false)}
        initialView="form"
        initialType="issue"
      />
    </>
  );
};

export default HelpPage;
