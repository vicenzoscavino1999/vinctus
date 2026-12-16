import LegalDocument, { type LegalSection } from '@/features/legal/components/LegalDocument';
import { legalLinkClass, legalSecurityLinkClass } from '@/features/legal/legalFormat';
import { LEGAL_COPY, LEGAL_LINKS } from '@/shared/constants';

const SECTIONS: LegalSection[] = [
  {
    id: 'datos',
    title: 'Datos que recopilamos',
    body: (
      <p>
        Guardamos el nombre, el correo y el identificador de tu cuenta. Si tu proveedor facilita un
        teléfono asociado a tu cuenta, podemos guardarlo en tu perfil privado. También guardamos lo
        que compartes, como tu ciudad, publicaciones, mensajes, notas de voz, archivos y lugares de
        encuentro, así como tus conexiones, reacciones y registros técnicos de seguridad. No
        vendemos tus datos ni rastreamos tu actividad en otras apps.
      </p>
    ),
  },
  {
    id: 'uso',
    title: 'Para qué usamos los datos',
    body: (
      <p>
        Usamos los datos para autenticación, funcionamiento de la red social, prevención de abuso,
        moderación y soporte. Usamos tus intereses para sugerir grupos y, si activas los avisos,
        asociamos a tu cuenta un identificador del dispositivo para entregarlos. En iPhone solo
        pedimos acceso al micrófono cuando grabas una nota de voz y a tus fotos cuando eliges
        adjuntarlas.
      </p>
    ),
  },
  {
    id: 'proveedores',
    title: 'Proveedores externos',
    body: (
      <>
        <p>
          Usamos Firebase y Vercel para el acceso a la cuenta, el almacenamiento y los servicios de
          la app. Apple y Firebase entregan los avisos del iPhone. Al abrir un mapa, el proveedor
          puede recibir el nombre o la dirección del encuentro. Google y Firebase pueden recopilar
          datos técnicos y de diagnóstico. Google puede vincular datos de uso a los identificadores
          de usuario y dispositivo para analizar su servicio de inicio de sesión.{' '}
          {LEGAL_COPY.aiDisclosure}
        </p>
        <p>
          Usamos los servicios de la API de YouTube para buscar y mostrar videos. Al cargar el
          reproductor, YouTube recibe datos de conexión y el identificador del video. Puede usar
          cookies o tecnologías similares. En el modo de privacidad mejorada que usamos, los
          anuncios que pueda mostrar el reproductor no se personalizan. Consulta la{' '}
          <a className={legalLinkClass} href="https://policies.google.com/privacy">
            Política de Privacidad de Google
          </a>
          .
        </p>
      </>
    ),
  },
  {
    id: 'retencion',
    title: 'Retención, menores y eliminación de cuenta',
    body: (
      <p>
        Vinctus no está dirigido a menores de 13 años (o la edad mínima legal de tu país). Puedes
        solicitar la eliminación de tu cuenta desde Configuración &gt; Privacidad y seguridad (o en
        la app iOS desde Perfil &gt; Ajustes &gt; Zona de riesgo). El borrado en Vinctus se inicia
        de inmediato y puede tardar hasta 30 días. Si inicias sesión con Google, puede estimar tu
        ubicación a partir de la dirección IP para prevenir el fraude. Firebase Authentication
        conserva las IP unas semanas. Según la{' '}
        <a className={legalLinkClass} href="https://firebase.google.com/support/privacy">
          información de privacidad de Firebase
        </a>
        , eliminar los demás datos de autenticación de sus sistemas y copias de seguridad puede
        tardar hasta 180 días a partir de la solicitud de borrado a Firebase.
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
