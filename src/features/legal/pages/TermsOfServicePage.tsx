import LegalDocument, { type LegalSection } from '@/features/legal/components/LegalDocument';
import { legalLinkClass, legalSecurityLinkClass } from '@/features/legal/legalFormat';
import { LEGAL_COPY, LEGAL_LINKS } from '@/shared/constants';

const SECTIONS: LegalSection[] = [
  {
    id: 'edad-y-uso',
    title: 'Edad mínima y uso aceptable',
    body: (
      <p>
        Debes tener al menos 13 años (o la edad mínima legal de tu país) para usar Vinctus.
        Aplicamos tolerancia cero con contenido ilegal, acoso, discursos de odio, contenido sexual
        explícito, fraude, spam, suplantación de identidad o cualquier contenido que ponga en riesgo
        a menores.
      </p>
    ),
  },
  {
    id: 'contenido',
    title: 'Contenido generado por usuarios',
    body: (
      <>
        <p>
          Publica solo contenido propio o que tengas permiso para compartir. Conservas tus derechos
          y nos das permiso para guardar, mostrar y distribuir tu contenido en Vinctus mientras esté
          publicado. Puedes denunciar una infracción desde la publicación o escribir al correo de
          soporte.
        </p>
        <p>
          Puedes reportar y bloquear usuarios desde la app. Revisamos denuncias y podemos retirar
          contenido objetable o suspender cuentas que incumplan las normas para proteger la
          comunidad.
        </p>
        <p>{LEGAL_COPY.moderationSla}</p>
      </>
    ),
  },
  {
    id: 'cuenta',
    title: 'Cuenta y seguridad',
    body: (
      <p>
        Eres responsable de la actividad de tu cuenta y de mantener seguras tus credenciales. Puedes
        eliminar tu cuenta desde Configuración &gt; Privacidad y seguridad o desde la app iOS
        (Perfil &gt; Ajustes &gt; Zona de riesgo).
      </p>
    ),
  },
  {
    id: 'ia',
    title: 'IA y terceros',
    body: (
      <>
        <p>{LEGAL_COPY.aiDisclosure}</p>
        <p>
          Vinctus usa los servicios de la API de YouTube. Al usar Vinctus aceptas también los{' '}
          <a className={legalLinkClass} href="https://www.youtube.com/t/terms">
            Términos del Servicio de YouTube
          </a>
          .
        </p>
      </>
    ),
  },
  {
    id: 'contacto',
    title: 'Contacto y soporte',
    body: (
      <p>
        Soporte general:{' '}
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

const TermsOfServicePage = () => <LegalDocument id="terms" sections={SECTIONS} />;

export default TermsOfServicePage;
