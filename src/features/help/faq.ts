import { Bell, PenSquare, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';

export type FaqItem = {
  id: string;
  question: string;
  answer: string;
};

export type FaqTopic = {
  id: string;
  title: string;
  icon: LucideIcon;
  items: FaqItem[];
};

/** The help center's questions, grouped by what they are about. */
export const FAQ_TOPICS: FaqTopic[] = [
  {
    id: 'account',
    title: 'Tu cuenta',
    icon: UserRound,
    items: [
      {
        id: 'profile',
        question: '¿Cómo cambio mi foto o datos de perfil?',
        answer: 'Perfil > Editar > Guardar.',
      },
      {
        id: 'password',
        question: '¿Cómo recupero mi contraseña?',
        answer:
          "En el inicio de sesión toca 'Olvidé mi contraseña' y sigue las instrucciones del correo.",
      },
      {
        id: 'delete-account',
        question: '¿Cómo elimino mi cuenta?',
        answer: 'Configuración > Privacidad y seguridad > Eliminar cuenta.',
      },
    ],
  },
  {
    id: 'posting',
    title: 'Publicar',
    icon: PenSquare,
    items: [
      {
        id: 'publish',
        question: '¿Por qué no puedo publicar o comentar?',
        answer:
          'Revisa tu conexión. Si persiste, cierra sesión y vuelve a entrar. Si aún falla, envía un reporte desde Ayuda y comentarios.',
      },
      {
        id: 'uploads',
        question: 'No puedo subir fotos o archivos, ¿qué hago?',
        answer: 'Verifica permisos de galería/cámara, el tamaño del archivo y tu conexión.',
      },
      {
        id: 'delete',
        question: '¿Cómo borro una publicación?',
        answer: "Abre tu publicación > '...' > Eliminar.",
      },
    ],
  },
  {
    id: 'safety',
    title: 'Seguridad y reportes',
    icon: ShieldCheck,
    items: [
      {
        id: 'report',
        question: '¿Cómo reporto un usuario o contenido?',
        answer:
          "Si ves el botón '...', usa Reportar. Evaluamos los reportes según las Normas de la comunidad y podemos retirar contenido o limitar cuentas.",
      },
      {
        id: 'report-followup',
        question: '¿Qué pasa después de enviar un reporte?',
        answer:
          'Revisamos cada denuncia en un máximo de 24 horas. Si necesitamos más información, soporte te contactará. La primera respuesta puede tardar hasta 24 horas en casos de seguridad y hasta 72 horas en casos generales.',
      },
    ],
  },
  {
    id: 'notifications',
    title: 'Notificaciones',
    icon: Bell,
    items: [
      {
        id: 'notifications',
        question: '¿Cómo funcionan las notificaciones?',
        answer: 'Ajustes > Notificaciones. Activa o desactiva por tipo.',
      },
    ],
  },
];

/** Lowercase and without accents, so "contrasena" finds "contraseña". */
export const normalizeForSearch = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** The topics with only the questions that match every word of the query (all when empty). */
export const filterFaq = (topics: FaqTopic[], query: string): FaqTopic[] => {
  const words = normalizeForSearch(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return topics;
  return topics
    .map((topic) => ({
      ...topic,
      items: topic.items.filter((item) => {
        const haystack = normalizeForSearch(`${topic.title} ${item.question} ${item.answer}`);
        return words.every((word) => haystack.includes(word));
      }),
    }))
    .filter((topic) => topic.items.length > 0);
};
