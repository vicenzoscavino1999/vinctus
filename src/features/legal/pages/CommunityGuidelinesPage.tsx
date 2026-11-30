import LegalDocument, { type LegalSection } from '@/features/legal/components/LegalDocument';
import { legalLinkClass, legalSecurityLinkClass } from '@/features/legal/legalFormat';
import { LEGAL_COPY, LEGAL_LINKS } from '@/shared/constants';

const SECTIONS: LegalSection[] = [
  {
    id: 'respeto',
    title: 'Respeto y seguridad',
    body: <p>No permitimos acoso, amenazas, doxxing, extorsión ni contenido de odio.</p>,
  },
  {
    id: 'prohibido',
    title: 'Contenido prohibido',
    body: (
      <ul className="space-y-2 pl-5 list-disc marker:text-brand-gold">
        <li>Contenido ilegal o de explotación sexual de menores.</li>
        <li>Fraude, phishing, suplantación de identidad y estafas.</li>
        <li>Spam masivo, manipulación coordinada o infracción de derechos de autor.</li>
      </ul>
    ),
  },
  {
    id: 'reportes',
    title: 'Reportes y moderación',
    body: (
      <>
        <p>
          Puedes reportar y bloquear usuarios, grupos, posts y comentarios desde la app. Evaluamos
          según prioridad y podemos retirar contenido o limitar cuentas.
        </p>
        <p>{LEGAL_COPY.moderationSla}</p>
      </>
    ),
  },
  {
    id: 'cumplimiento',
    title: 'Cumplimiento',
    body: (
      <p>
        Las reincidencias o infracciones graves pueden terminar en suspensión o expulsión
        permanente.
      </p>
    ),
  },
  {
    id: 'contacto',
    title: 'Contacto de seguridad',
    body: (
      <p>
        Soporte:{' '}
        <a className={legalLinkClass} href={`mailto:${LEGAL_LINKS.supportEmail}`}>
          {LEGAL_LINKS.supportEmail}
        </a>
        . Seguridad y abuso:{' '}
        <a className={legalSecurityLinkClass} href={`mailto:${LEGAL_LINKS.securityEmail}`}>
          {LEGAL_LINKS.securityEmail}
        </a>
        .
      </p>
    ),
  },
];

const CommunityGuidelinesPage = () => (
  <LegalDocument id="community-guidelines" sections={SECTIONS} />
);

export default CommunityGuidelinesPage;
