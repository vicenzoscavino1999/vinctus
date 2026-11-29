import LegalDocument, { type LegalSection } from '@/features/legal/components/LegalDocument';
import { legalLinkClass, legalSecurityLinkClass } from '@/features/legal/legalFormat';
import { LEGAL_COPY, LEGAL_LINKS } from '@/shared/constants';

const SECTIONS: LegalSection[] = [
  {
    id: 'datos',
    title: 'Datos que recopilamos',
    body: (
      <p>
        Recopilamos datos de cuenta (correo, uid, nombre de perfil), contenido que publicas o envías
        (incluyendo mensajes, notas de voz y archivos adjuntos), metadatos de uso y registros
        técnicos de seguridad necesarios para operar Vinctus. No vendemos tus datos ni rastreamos tu
        actividad en otras apps.
      </p>
    ),
  },
  {
    id: 'uso',
    title: 'Para qué usamos los datos',
    body: (
      <p>
        Usamos los datos para autenticación, funcionamiento de la red social, prevención de abuso,
        moderación, soporte y mejora operativa. En iPhone solo pedimos acceso al micrófono cuando
        grabas una nota de voz y a tus fotos cuando eliges adjuntarlas.
      </p>
    ),
  },
  {
    id: 'proveedores',
    title: 'Proveedores externos',
    body: (
      <p>
        Operamos sobre Google Firebase y Vercel para autenticación, base de datos, almacenamiento y
        APIs. {LEGAL_COPY.aiDisclosure}
      </p>
    ),
  },
  {
    id: 'retencion',
    title: 'Retención, menores y eliminación de cuenta',
    body: (
      <p>
        Vinctus no está dirigido a menores de 13 años (o la edad mínima legal de tu país). Puedes
        solicitar la eliminación de tu cuenta desde Configuración &gt; Privacidad y seguridad (o en
        la app iOS desde Perfil &gt; Ajustes &gt; Zona de riesgo). El borrado inicia de inmediato y
        se completa en un máximo de 30 días.
      </p>
    ),
  },
  {
    id: 'contacto',
    title: 'Contacto',
    body: (
      <p>
        Para privacidad o ejercicio de derechos puedes escribir a{' '}
        <a className={legalLinkClass} href={`mailto:${LEGAL_LINKS.supportEmail}`}>
          {LEGAL_LINKS.supportEmail}
        </a>
        . Para incidentes de seguridad usa{' '}
        <a className={legalSecurityLinkClass} href={`mailto:${LEGAL_LINKS.securityEmail}`}>
          {LEGAL_LINKS.securityEmail}
        </a>
        .
      </p>
    ),
  },
];

const PrivacyPolicyPage = () => <LegalDocument id="privacy" sections={SECTIONS} />;

export default PrivacyPolicyPage;
