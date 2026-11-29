import type { ReactNode } from 'react';
import {
  ExternalLink,
  FileText,
  Mail,
  Scale,
  ShieldAlert,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  SettingsGroup,
  SettingsHeader,
  SettingsLinkRow,
  SettingsRow,
} from '@/features/settings/components/SettingsList';
import { formatLegalDate } from '@/features/legal/legalFormat';
import { LEGAL_COPY, LEGAL_LINKS } from '@/shared/constants';

export type LegalDocumentId = 'privacy' | 'terms' | 'community-guidelines';

export type LegalSection = {
  id: string;
  title: string;
  body: ReactNode;
};

const DOCUMENTS: Record<
  LegalDocumentId,
  { title: string; summary: string; path: string; icon: LucideIcon; publicUrl: string }
> = {
  privacy: {
    title: 'Política de privacidad',
    summary: 'Cómo usamos y protegemos tus datos',
    path: '/legal/privacy',
    icon: FileText,
    publicUrl: LEGAL_LINKS.privacyPolicyPublicUrl,
  },
  terms: {
    title: 'Términos de servicio',
    summary: 'Las condiciones para usar Vinctus',
    path: '/legal/terms',
    icon: Scale,
    publicUrl: LEGAL_LINKS.termsOfServicePublicUrl,
  },
  'community-guidelines': {
    title: 'Normas de la comunidad',
    summary: 'Qué está permitido y cómo se modera',
    path: '/legal/community-guidelines',
    icon: Users,
    publicUrl: LEGAL_LINKS.communityGuidelinesPublicUrl,
  },
};

const DOCUMENT_ORDER: LegalDocumentId[] = ['privacy', 'terms', 'community-guidelines'];

/**
 * A legal document (privacidad, términos, normas): its title and date, an index of its sections,
 * the numbered sections, how to contact us, and the other documents.
 */
export default function LegalDocument({
  id,
  sections,
}: {
  id: LegalDocumentId;
  sections: LegalSection[];
}) {
  const navigate = useNavigate();
  const current = DOCUMENTS[id];

  const scrollToSection = (sectionId: string) => {
    document.getElementById(sectionId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="mx-auto max-w-2xl pb-24 fade-in">
      <SettingsHeader
        title={current.title}
        subtitle={`Actualizado el ${formatLegalDate(LEGAL_COPY.lastUpdated)}`}
        onBack={() => navigate(-1)}
      />

      <p className="text-[15px] leading-relaxed text-neutral-300">{current.summary}.</p>

      <nav
        aria-label="En esta página"
        className="mt-6 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4"
      >
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-neutral-500">
          En esta página
        </h2>
        <ol className="space-y-1">
          {sections.map((section, index) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  scrollToSection(section.id);
                }}
                className="flex items-baseline gap-3 rounded-lg px-1 py-1 text-sm text-neutral-300 transition-colors hover:text-white"
              >
                <span className="w-5 shrink-0 text-xs font-medium tabular-nums text-brand-gold">
                  {index + 1}
                </span>
                {section.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <article className="mt-10 space-y-8">
        {sections.map((section, index) => (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={`${section.id}-title`}
            className="scroll-mt-24 border-t border-white/[0.06] pt-8 first:border-t-0 first:pt-0"
          >
            <div className="flex items-start gap-4">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand-gold/30 bg-brand-gold/10 text-sm font-medium tabular-nums text-brand-gold"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-3">
                <h2 id={`${section.id}-title`} className="font-display text-xl text-white">
                  {section.title}
                </h2>
                <div className="space-y-3 text-[15px] leading-7 text-neutral-300">
                  {section.body}
                </div>
              </div>
            </div>
          </section>
        ))}
      </article>

      <div className="mt-12 space-y-8">
        <SettingsGroup title="¿Tienes dudas?">
          <SettingsLinkRow
            icon={Mail}
            label="Escribir a soporte"
            detail={LEGAL_LINKS.supportEmail}
            href={`mailto:${LEGAL_LINKS.supportEmail}`}
          />
          <SettingsLinkRow
            icon={ShieldAlert}
            label="Seguridad y abuso"
            detail={LEGAL_LINKS.securityEmail}
            href={`mailto:${LEGAL_LINKS.securityEmail}`}
            tone="danger"
          />
        </SettingsGroup>

        <SettingsGroup title="Otros documentos">
          {DOCUMENT_ORDER.filter((other) => other !== id).map((other) => (
            <SettingsRow
              key={other}
              icon={DOCUMENTS[other].icon}
              label={DOCUMENTS[other].title}
              detail={DOCUMENTS[other].summary}
              onClick={() => navigate(DOCUMENTS[other].path)}
            />
          ))}
        </SettingsGroup>

        <a
          href={current.publicUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 px-1 text-xs uppercase tracking-wider text-neutral-500 transition-colors hover:text-white"
        >
          Ver versión pública
          <ExternalLink size={14} />
        </a>
      </div>
    </div>
  );
}
