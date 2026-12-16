# Vinctus para iPhone · Privacidad y edad

Borrador para contrastar con el archivo firmado y los servicios activos antes de publicar las respuestas en App Store Connect.

## Datos vinculados a la cuenta

El [manifiesto de la app](../ios-native/VinctusNative/Resources/PrivacyInfo.xcprivacy) indica que estos datos se usan para funciones de la app. No declara seguimiento publicitario.

| Categorías de Apple                                          | Uso en Vinctus                                                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Nombre, correo y teléfono                                    | Datos de inicio de sesión. El teléfono solo se copia al perfil privado si el proveedor ya lo tiene asociado a la cuenta. |
| Ubicación aproximada                                         | Ciudad o lugar que la persona escribe en su perfil. La app no pide acceso al GPS.                                        |
| Contactos                                                    | Relaciones entre cuentas, como seguidores y amistades. La app no lee la agenda del iPhone.                               |
| Mensajes, fotos o videos, audio y otro contenido del usuario | Conversaciones, notas de voz, publicaciones, archivos, biografía, denuncias y comentarios.                               |
| Identificadores de usuario y dispositivo                     | Identificador de Firebase y registro del dispositivo para recibir avisos.                                                |
| Interacción con el producto                                  | Reacciones y categorías seguidas. Los intereses también se usan para personalizar las sugerencias de grupos.             |

Revisar el informe de privacidad del archivo firmado, incluidos los SDK de Firebase, Google Sign-In y el reproductor de YouTube. Verificar el tratamiento y la conservación de datos de diagnóstico, soporte, mensajes y proveedores de IA antes de completar las etiquetas. El manifiesto por sí solo no actualiza la ficha de Apple.

## Edad y contenido

- Declarar red social, contenido generado por usuarios y mensajes o chat. Hay funciones opcionales de IA. Se pueden denunciar publicaciones y bloquear cuentas.
- La edad mínima de los términos es 13 años, sujeta a los límites del país. La consulta de edad de Apple depende de la versión de iOS y de la elegibilidad de la cuenta. No afirmar que existe una comprobación universal. Revisar si corresponde restringir territorios.
- Valorar los campos de ubicación compartida por la ciudad opcional y los encuentros. Revisar las frecuencias del contenido accesible y el resultado del cuestionario por territorio. No marcar controles parentales que la app no ofrece.
- Confirmar derechos del contenido de usuarios y videos de terceros. Verificar la situación del titular para distribuir en la UE antes de elegir mercados.

[Privacidad de Apple](https://developer.apple.com/app-store/app-privacy-details/) · [Declaraciones de Firebase](https://firebase.google.com/docs/ios/app-store-data-collection) · [Definiciones de edad](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions)
