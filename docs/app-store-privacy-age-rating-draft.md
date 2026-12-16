# Vinctus para iPhone · Privacidad y edad

## Borrador para Privacidad de la app

La app y sus proveedores recopilan datos. El [manifiesto de Vinctus](../ios-native/VinctusNative/Resources/PrivacyInfo.xcprivacy) declara 12 tipos. Al combinarlo con los manifiestos de las dependencias indicadas en `Package.resolved` se identifican 15. La tabla resume las respuestas propuestas para Apple. Ninguno de los manifiestos revisados declara seguimiento publicitario.

| Datos                                                                           | Vinculados a la identidad | Finalidades                                  | Motivo                                                                                                                                        |
| ------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Nombre, correo y teléfono                                                       | Sí                        | Funcionalidad                                | Cuenta e inicio de sesión. El teléfono depende de lo que proporcione la cuenta.                                                               |
| Ubicación aproximada                                                            | Sí                        | Funcionalidad                                | Ciudad opcional del perfil. No se consulta la posición GPS del iPhone.                                                                        |
| Contactos                                                                       | Sí                        | Funcionalidad                                | Relaciones entre cuentas, como seguidores y amistades. No se lee la agenda.                                                                   |
| Correos o mensajes de texto, fotos o videos, audio y otro contenido del usuario | Sí                        | Funcionalidad                                | Conversaciones, notas de voz, archivos, publicaciones, biografía, denuncias y comentarios.                                                    |
| Identificadores de usuario y de dispositivo                                     | Sí                        | Funcionalidad y análisis                     | Autenticación, avisos y análisis del inicio de sesión de Google. El identificador de avisos queda asociado a la cuenta.                       |
| Interacción con el producto                                                     | Sí                        | Funcionalidad y personalización del producto | Reacciones, categorías e intereses para sugerir grupos.                                                                                       |
| Otros datos de uso                                                              | Sí                        | Análisis                                     | Google Sign-In.                                                                                                                               |
| Otros tipos de datos                                                            | Sí                        | Funcionalidad y análisis                     | Google Sign-In y Firebase Messaging.                                                                                                          |
| Otros datos de diagnóstico                                                      | No, según los SDK         | Funcionalidad y análisis                     | Firebase Auth, Installations, Firestore, Messaging y Google Data Transport. Comprobar si el servidor conserva errores asociados a una cuenta. |

Si varios componentes recogen un mismo tipo, se incluyen sus distintos usos y se marca como vinculado si alguno lo vincula. Ver [Google Sign-In 9.1.0](https://github.com/google/GoogleSignIn-iOS/blob/9.1.0/GoogleSignIn/Sources/Resources/PrivacyInfo.xcprivacy), [Firebase Messaging 11.15.0](https://github.com/firebase/firebase-ios-sdk/blob/11.15.0/FirebaseMessaging/Sources/Resources/PrivacyInfo.xcprivacy) y [Firebase Auth 11.15.0](https://github.com/firebase/firebase-ios-sdk/blob/11.15.0/FirebaseAuth/Sources/Resources/PrivacyInfo.xcprivacy).

Antes de confirmar las etiquetas en [App Store Connect](https://appstoreconnect.apple.com/apps/6759394348/distribution), contrastar el informe agregado de Xcode con el tratamiento efectivo de las vistas web de YouTube, las consultas de IA, el soporte y los registros del servidor. Un anuncio no personalizado no implica por sí solo seguimiento. Revisar qué información conserva el proveedor y para qué la utiliza. Apple requiere incluir las prácticas de los proveedores. La ficha se guarda por separado del manifiesto.

## Edad y contenido

Apple [confirmó las 26 respuestas](https://github.com/vicenzoscavino1999/vinctus/actions/runs/49693169103) del borrador. En 171 territorios, entre ellos Perú, México, España y Estados Unidos, el resultado es 13+. En un territorio es 15+ y en tres es 16+. Esas clasificaciones no indican que se haya activado la distribución.

- Se declararon red social, contenido de usuarios, chat, ubicación compartida y comprobación de edad en los dispositivos compatibles. La comprobación depende de la región y del sistema. No se declaró un bloqueo universal para menores de 13 años.
- Se indicó lenguaje vulgar y temas adultos ocasionales. Al valorar los videos musicales se incluyeron posibles referencias ocasionales al alcohol y la posibilidad de que el reproductor muestre anuncios. Revisar las frecuencias si cambia el contenido.
- El copyright está confirmado. Los permisos de terceros siguen pendientes. No se ha certificado la disponibilidad de derechos en todos los países.

## Comprobaciones de contenido de terceros

1. Los términos de Vinctus incluyen permiso para mostrar lo que publican sus usuarios y un canal de reclamación. Verificar también la procedencia de los videos, imágenes, música y demás material que incorpora directamente Vinctus.
2. Las historias muestran videos con el reproductor de YouTube en modo de privacidad mejorada. El buscador solicita videos insertables. Revisar también los identificadores de reserva de `StoriesRepo.swift` y las restricciones territoriales. Los avisos de YouTube y Google están preparados en los borradores de términos y privacidad. Comprobar que las páginas públicas los incluyan antes del lanzamiento.
3. Guardar la evidencia de autorización para los usos previstos. Cuando el titular confirme los permisos de terceros se podrá completar la declaración en Apple. La revisión y la publicación pública requieren su confirmación expresa.

[Privacidad de Apple](https://developer.apple.com/app-store/app-privacy-details/) · [Datos de Firebase](https://firebase.google.com/docs/ios/app-store-data-collection) · [Clasificación por edad](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions) · [Contenido de terceros](https://developer.apple.com/app-store/review/guidelines/#intellectual-property) · [Políticas de YouTube](https://developers.google.com/youtube/terms/developer-policies/)
