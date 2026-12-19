const normalizeValue = (value: string | undefined, fallback: string): string => {
  const raw = (value ?? '').trim();
  return raw.length > 0 ? raw : fallback;
};

export const LEGAL_LINKS = {
  privacyPolicyPublicUrl: normalizeValue(import.meta.env.VITE_PRIVACY_POLICY_URL, '/privacy.html'),
  termsOfServicePublicUrl: normalizeValue(import.meta.env.VITE_TERMS_OF_SERVICE_URL, '/terms.html'),
  communityGuidelinesPublicUrl: normalizeValue(
    import.meta.env.VITE_COMMUNITY_GUIDELINES_URL,
    '/community-guidelines.html',
  ),
  supportPublicUrl: normalizeValue(import.meta.env.VITE_SUPPORT_URL, '/support.html'),
  supportEmail: normalizeValue(import.meta.env.VITE_SUPPORT_EMAIL, 'vicenzoscavino52@gmail.com'),
  securityEmail: normalizeValue(import.meta.env.VITE_SECURITY_EMAIL, 'vicenzoscavino52@gmail.com'),
} as const;

export const LEGAL_COPY = {
  aiDisclosure:
    'Con tu permiso, OpenAI recibe tus mensajes, el historial del chat, las imágenes que adjuntes y los temas y personajes de Arena para generar respuestas. Si desactivas OpenAI en el chat web, Google Gemini o NVIDIA reciben los mensajes y el historial.',
  aiConsent:
    'Debes aceptar el envío de mensajes a proveedores externos de IA antes de usar AI Chat o Arena IA.',
  moderationSla:
    'Revisamos cada denuncia en un máximo de 24 horas. Damos prioridad a los riesgos de seguridad.',
  moderationNotice:
    'Los reportes y bloqueos se evalúan según las Normas de la comunidad y podemos retirar contenido o limitar cuentas.',
  lastUpdated: '2026-12-16',
} as const;
