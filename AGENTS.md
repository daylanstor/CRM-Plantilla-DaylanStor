# Contexto del proyecto (plantilla CRM WhatsApp + IA)

CRM comercial para WhatsApp con agente de IA. Next.js 15, PostgreSQL, YCloud (WhatsApp) y Google Gemini. Se despliega en EasyPanel con Nixpacks (`nixpacks.toml`); el arranque aplica las migraciones y levanta la app y el trabajador de la cola.

## Reglas de oro
- **El CRM funciona: no alterar la lógica interna sin necesidad.** Cada cambio va en una rama aparte, con `npm test` y `npm run build` antes de subirlo, y se anota aquí.
- Nunca guardar claves en Git. Los valores reales viven en las variables de entorno (`.env.example` lista los nombres).
- Las migraciones (`db/migrations`) son aditivas e idempotentes: no borran datos. Un cambio de esquema = una migración nueva.
- La IA solo usa fichas **publicadas** (`APPROVED`) de la base de conocimiento y solo responde a los números de `AI_TEST_PHONE` (separados por comas); con `*` atiende a todos y vacía no responde a nadie.
- No inventar precios, stock, pagos, tiempos ni cobertura: si falta el dato, se deriva al asesor.

## Cómo funciona (resumen)
1. `POST /api/webhook/ycloud` valida la firma, guarda el evento y el mensaje (`persistInboundMessage`) y encola un trabajo en `ai_response_jobs` que vence a los 12 s (agrupa los mensajes del cliente).
2. `src/lib/ai-queue.ts` toma el trabajo, llama a `createGeminiReply` (`src/lib/ai.ts`) y envía texto, imagen del producto y cierre. Tras enviar la foto espera su entrega y la reintenta una vez si falla (`waitForDelivery`).
3. `src/lib/ai.ts`: transcribe audios, identifica imágenes contra el catálogo, detecta intención de compra y arma la respuesta con la base de conocimiento. Si falta información marca `needsHuman` y se crea un seguimiento de prioridad alta.
4. Los estados de entrega llegan por `whatsapp.message.updated` (`persistOutboundStatus`) y los precios por `recordWhatsappPricing`.
5. Solo los pedidos `PAID` cuentan como ventas (`sales_orders`).

## Piezas clave
- Personalización: `src/lib/brand.ts` (nombre, zonas de entrega) y `src/app/brand.css` (colores y fuentes).
- Conocimiento: `/knowledge`; categorías `PRODUCTO`, `REGLAS`, `RESTRICCIONES`, `FORMA_DE_HABLAR`. La ficha `Ubicación y atención` (si está publicada) responde "¿dónde están?" sin derivar.
- Panel: `src/components/MetricsDashboard.tsx` + `/api/analytics`. El costo de IA se calcula al consultar con `GOOGLE_AI_*_COST_PER_MILLION`.
- Campañas Meta: `/campaigns` y `/api/campaigns` (solo lectura): temperatura sugerida (`src/lib/lead-score.ts`) y ventana de 24 h (`WindowChip`). No cambia etapas ni lo que responde la IA.
- Usuarios: administradores y asesores; el asesor solo ve las conversaciones que se le asignan.
- Diagnósticos (administradores, solo lectura): `/api/diagnostics/ai`, `/webhooks`, `/pricing`, `/delivery`.
- `middleware.ts`: todo exige sesión salvo `/login`, el webhook, `/api/health`, `/products/`, `/brand/`.

## Detalles que conviene recordar
- Las fotos de `public/products` deben pesar ~100 KB: WhatsApp las descarga desde `APP_BASE_URL` y puede fallar por tiempo de espera.
- `webhook_events.payload` puede quedar guardado como texto JSON (no objeto): al leerlo con SQL hay que contemplar ambos casos.
- `/api/health` confirma configuración, no entrega real: probar siempre con un mensaje real.
- Los seguimientos se listan en `/api/tasks` con consultas parametrizadas (no pegar valores en el SQL).

## Pruebas
`npm test` (pruebas puras en `tests/`) y `npm run build`. Variables solo por nombre en `.env.example`.
- **Audios:** la transcripción lee todas las partes de la respuesta de Gemini, acepta JSON con cercas o texto alrededor, reintenta una vez y acepta la transcripción aunque el modelo omita `intelligible`. Variable opcional `GOOGLE_AI_AUDIO_MODEL`: modelo de respaldo para el segundo intento (solo se usa si el primero falla). Si no se puede transcribir, queda `AUDIO_NOT_TRANSCRIBED` en la actividad de la conversación con el motivo.
- **Error 402/403/429 de Gemini:** si la IA deja de responder (texto, audio e imágenes), revisa `/api/diagnostics/ai`: un `lastError` con HTTP 402 significa problema de facturación o de la clave de Google AI Studio, no del CRM.
- **Mensajes del celular, pedidos y ventana de anuncio:** los mensajes que el negocio envía desde la app WhatsApp Business llegan como eventos `whatsapp.smb.message.echoes` (activar ese evento en el webhook de YCloud) y se guardan como mensajes salientes de `HUMAN` (`persistBusinessAppMessage`), sin activar la IA. En columnas jsonb escribir siempre `${JSON.stringify(x)}::text::jsonb` (con `::jsonb` solo, el valor se codifica dos veces y los CHECK fallan: los pedidos daban error 500). El chip de ventana muestra la ventana de anuncio (7 días sin costo, estimada hasta que YCloud la confirme) y la de 24 h.
- **Resumen por chat y Análisis IA:** migración 020 (`conversation_summaries`, `ai_insights`). `src/lib/gemini.ts` es el cliente JSON de Gemini (registra su gasto en `ai_usage`). Resumen: `/api/conversations/{id}/summary` + `ConversationSummary` en la ficha del contacto. Análisis: `/insights` y `/api/insights` (solo administradores), tres cortes por día en hora de Lima (mañana 0-12, tarde 12-18, noche 18-24); un corte terminado se analiza una sola vez y el corte en curso se renueva cada 20 min; incluye acciones (abrir chat, crear seguimiento). Costo: unos centavos de dólar al día.

- **Menú y páginas tipo tienda (2026-12-11):** menú lateral agrupado (`AppSidebar.tsx` + `src/app/sidebar.css`): Inicio, Conversaciones (submenú Todas / Necesita atención / Ventas), Pedidos, Productos, Seguimientos · Mi equipo: Vendedor IA (`/knowledge`) · Mi negocio: Campañas, Contactos, Oportunidades, Métricas IA, Configuración. Contadores de solo lectura en `/api/nav-counts`. La bandeja usa `?vista=atencion|ventas` (mismas reglas que los contadores) y estados/origen en desplegables. `/pedidos` (lista de `sales_orders` vía `/api/orders`, exportar CSV; los pedidos se siguen creando desde el chat) y `/catalogo` (fichas PRODUCTO; "Editar" abre `/knowledge?producto=<id>`, "Nuevo" `/knowledge?nuevo=producto`). No se tocó la lógica de IA, webhook ni ventas. La página se llama `/catalogo` porque `/products/` es ruta pública de fotos.
- **Paleta violeta (2026-12-11):** colores principales en `:root` de `brand.css` (`--coral` = violeta #8d3f87, `--coral-dark` #6a2f65, `--coral-soft` #f3e8f2, grises piedra) y tipografía Bricolage Grotesque. Los colores fijos de los demás CSS/TSX se pasaron a la misma paleta (violeta y grises); verde, ámbar y rojo de estados no cambian.
- **OpenRouter (2026-12-11):** `src/lib/ai-provider.ts` es el conector único del modelo. Si hay `GOOGLE_AI_API_KEY` llama a Google directo; si no, usa `OPENROUTER_API_KEY` (`AI_PROVIDER` lo fuerza). Recibe y devuelve el formato Gemini, así `ai.ts` y `gemini.ts` no cambiaron su lógica: solo llaman a `generateContent`. El modelo sigue en `GOOGLE_AI_MODEL` (con o sin `google/`). Imágenes van como `image_url` y notas de voz como `input_audio` (ogg). `/api/health` muestra `aiProvider`. Prueba: `tests/ai-provider.test.mjs`.

## Video por producto
- `knowledge_entries.video_url` (migración 021). Campo "Video del producto" en Vendedor IA; MP4 en `/products/*.mp4` o URL HTTPS.
- Si el cliente pide video ("¿tienes video?", "¿cómo funciona?", "en acción") y el producto detectado tiene video, la IA lo envía con `sendYcloudVideo` en lugar de la foto (`requestedProductVideo`).
- Fotos y video del perrito robot en `public/products/perrito-robot-*.jpg` y `perrito-robot.mp4`.

## Imagen de colores por producto
- `knowledge_entries.colors_url` (migración 022). Campo "Imagen de colores" en Vendedor IA.
- Cuando el cliente dice que lo quiere (`wantsToBuy`: "sí quiero", "lo quiero", "quiero uno", "me lo llevo"…), la IA envía la imagen de colores y pregunta color y distrito. No la reenvía si ya se mandó en los últimos 30 min.
- **Seguimiento automático** (`src/lib/followup-steps.ts`, `src/lib/followups.ts`, revisado por el worker cada minuto): solo para chats con IA activa que llegaron por anuncio de Meta (`entry_source='META_AD'`, dentro de los 7 días de ventana gratis) y para el número de prueba explícito. Tipo 1: texto a los 10 min y 1 h; foto + texto a las 3, 6 y 10 h (imágenes de seguimiento del producto, cada una una sola vez por chat). Tipo 2: plantillas de Meta `seguimiento_promo_24h/36h/48h` (5 %, delivery gratis Lima/pilas provincia, 10 %), salen solo cuando YCloud confirma que Meta aprobó esa plantilla (`isYcloudTemplateApproved`, caché 6 h aprobada / 15 min si no); `FOLLOWUP_PROMOS_ENABLED=false` las apaga; su texto en `PROMO_TEMPLATES` debe coincidir con el aprobado. Sin envíos de 9 p. m. a 8 a. m. (Lima). Si el cliente responde, la secuencia reinicia (`followup_anchor`/`followup_step`). `AUTO_FOLLOWUP_ENABLED=false` lo apaga.
- **Panel principal** (`/dashboard`, `src/components/PanelPrincipal.tsx`, `src/app/api/analytics/panel/route.ts`, solo lectura, solo ADMIN): KPIs (monto en pedidos, ventas en unidades, pedidos, conversaciones, tasa de conversión, inversión publicitaria), embudo entrantes → respondidas → con venta, rendimiento por anuncio (`referral_source_id`), clientes y ventas, ventas por período, top productos (ítems de `sales_orders`) y mapa de horarios (Lima, bloques de 3 h). Filtros: origen, diario/semanal/mensual, período, comparar, exportar CSV, editar widgets (localStorage). La inversión sale de Meta Marketing API si existen `META_ADS_ACCESS_TOKEN` y `META_AD_ACCOUNT_ID` (`src/lib/meta-ads.ts`, caché 10 min); sin ellos muestra S/ 0.00.
- **Presentación visual** (`src/lib/showcase.ts`, `sendShowcase` en `ai-queue.ts`): en los primeros 8 mensajes de la IA y antes de la intención de compra, cada respuesta de texto sobre un producto va seguida de una foto o el video aprobados (foto principal → video → fotos de seguimiento → colores; si el cliente menciona un color, va esa foto), sin repetir. `AI_SHOWCASE_ENABLED=false` lo apaga.
- **Probar IA** (`/probar-ia`, `src/components/AiSimulator.tsx`, `src/app/api/simulator/route.ts`): chat de práctica; usa `createGeminiReply` con `sandbox` (historial y memoria desde el navegador) y `extractLimaOrder` sin guardar. No envía por WhatsApp ni escribe mensajes, pedidos ni etiquetas.
- **Pedidos de Lima contra entrega** (`src/lib/lima-order.ts`, reglas puras en `src/lib/lima-order-rules.ts`, llamado desde `ai-queue.ts` antes de la respuesta normal): si el lote puede traer datos del pedido y el chat tiene interés de compra sin pedido activo, la IA extrae el pedido; solo se registra si el cliente confirmó, es de un distrito de Lima/Callao, dio dirección y día de entrega, y el producto existe con precio en su ficha ("PRECIO OFERTA: S/…"). Crea `sales_orders` PENDING (`payment_method=CONTRA_ENTREGA`, columnas `delivery_*`), pone la etiqueta "Compró", `lead_level=WON`, audita `AI_ORDER_LIMA` y envía el voucher (producto, color, cantidad, total, día, dirección, horario 11 a. m.–6 p. m., motorizado) pidiendo la ubicación si no la compartió. La ubicación de WhatsApp llega como texto con enlace de Google Maps y se guarda en el pedido. `AI_LIMA_ORDERS_ENABLED=false` lo apaga.
- **Solo mensajes gratis** (`ONLY_FREE_MESSAGES`, activo salvo `false`): `decideFreeSend` en `whatsapp-pricing.ts` + `checkFreeSend` en `free-send.ts`. Gratis = ventana de anuncio activa (o anuncio hace <24 h), o mensaje de servicio dentro de las 24 h con cupo de los 1.000 gratis del mes (margen 20). La IA no responde ni muestra "escribiendo" si tendría costo (chat queda pendiente, auditoría `AI_SKIPPED_COST`); los seguimientos esperan; el envío manual pide confirmación (`confirmCost`).
- **IA solo para anuncios de Meta** (`AI_ONLY_META_ADS`, activo salvo `false`): `persistInboundMessage(..., { requireAdSource })` solo encola respuesta si `entry_source='META_AD'` (el número de prueba explícito de `AI_TEST_PHONE` siempre). Los demás chats quedan para atención manual.
- **IA se detiene si el dueño escribe desde el celular:** `persistBusinessAppMessage` (evento `whatsapp.smb.message.echoes`) pasa el chat a `HUMAN`, cancela la respuesta pendiente (generation+1) y registra `AI_PAUSED_BY_PHONE`. Se reactiva con "IA activa" en el CRM.

## Pedidos de provincia (Shalom)
- La IA pide color, cantidad, nombre, DNI y agencia Shalom de destino. Con eso y la confirmación, registra el pedido (`payment_method='ADELANTO_YAPE'`, etiqueta "Adelanto pendiente") y envía el voucher con el adelanto y el Yape tomados de la base aprobada (`provincePaymentFromRules`).
- Una foto del cliente mientras el pedido espera un pago se toma como captura: etiqueta "Pago por validar" y la IA agradece sin confirmar el pago.
- El asesor avanza el pedido desde la tarjeta del pedido en el chat (`POST /api/conversations/[id]/sales/[saleId]/province`): `advance` (N.° de orden → voucher de envío, etiqueta "Compró"), `arrived` (código Shalom) y `paid` (clave de 4 dígitos → pedido Pagado).
- Probar IA simula todo con pagos ficticios y botones de prueba.

## Rompevistos (`/rompevistos`)
- Secuencias de seguimiento editables (tabla `rompevistos`, envíos en `rompevistos_sends`). Activadores: `SEEN` (el cliente no respondió tras X), `STAGE` (etapa del chat o del pedido: `ORDER_LIMA`, `ORDER_ADVANCE`, `ORDER_AGENCY`) y `SCHEDULED` (una vez al día a la hora elegida). Filtros: cobertura, etiqueta y producto. Campos `{nombre}` y `{producto}`.
- `processRompevistos()` corre en `ai-tick` (máx. 1 vez por minuto). Solo envía texto/imagen/video libres dentro de la ventana de 24 h, con las mismas reglas que el seguimiento automático (anuncio Meta o número de prueba, gratis, sin horario de descanso). Apagar todo con `ROMPEVISTOS_ENABLED=false`.
- Si hay un rompevistos `SEEN` activo, `processFollowups()` (seguimiento fijo) se pausa.
- Colores propios solo en esa sección (`src/app/rompevistos/rompevistos.css`).
- **Fotos y videos propios (2026-12-16):** botón «Subir foto o video» en cada tarjeta (`POST /api/rompevistos/media`, solo ADMIN). Se guardan en la tabla `rompevistos_media` (migración 047, `bytea`, sin S3) y se sirven públicos en `/rv-media/<uuid>.<ext>` (con Range para reproducir y adelantar). JPG/PNG hasta 5 MB; MP4 hasta 16 MB sale como video dentro del chat; de 16 a 100 MB (video largo) sale como texto + enlace al video (`rvSendMode`, `withVideoLink`). Los .MOV de iPhone se rechazan pidiendo exportar a MP4.
- **Arrastrar y soltar:** soltar un archivo sobre una tarjeta reemplaza su foto/video; soltarlo en cualquier otra parte de la página crea un rompevistos nuevo (apagado, nombre = nombre del archivo) por cada archivo. Si un archivo falla no queda tarjeta vacía. Fuera de la zona, el navegador no abre el archivo.

## IA en chats sin dato de anuncio
- La IA solo atiende chats META_AD (`AI_ONLY_META_ADS`), salvo: (1) el primer mensaje de un contacto nuevo llega como `unsupported` (WhatsApp error 131060, sin referral); (2) la IA ya respondió antes en ese chat; (3) el asesor toca "IA activa" (responde lo pendiente de las últimas 23,5 h).

## Oportunidades por conversación
- `src/lib/lead-stage.ts`: en cada ai-tick (máx. 1/min, 3 chats) la IA reclasifica chats META_AD con mensajes nuevos (quietos 3 min, activos 30 días) usando el prompt de `conversation-summary.ts` (etapa, acción llamar/escribir/esperar/cerrado, motivo). No baja a WON; respeta `lead_level_manual_at` hasta que haya mensajes nuevos. Apagar con `LEAD_STAGE_AI=false`.
- `/api/opportunities` (GET lista, POST admin "Clasificar ahora" 8 chats) y `OpportunitiesBoard.tsx`.

## Métricas Meta
- `/meta-ads` (`MetaAdsView.tsx`, `/api/meta-ads`, `src/lib/meta-insights.ts`): insights de Meta (cuenta, anuncio, día, campañas con estado y presupuesto) cruzados por `referral_source_id` = ad_id con chats, pedidos y ventas del CRM. Solo lectura, solo ADMIN, caché 5 min. Necesita `META_ADS_ACCESS_TOKEN` (ads_read) y `META_AD_ACCOUNT_ID`.

## Envíos y Por cobrar (14/12/2026)
- La etapa de cada pedido se calcula en `src/lib/order-stage.ts` con los datos que ya guarda (`shipped_at`, `arrived_at`, `advance_paid_at`, `status`). No hay columna de etapa.
- Lima contra entrega se mueve desde Pedidos (`POST /api/orders/[id]/delivery`: `dispatched`, `failed` con motivo, `delivered` = Pagado). No le escribe al cliente.
- Provincia (Shalom) sigue en el chat (`.../sales/[saleId]/province`), porque cada paso envía un mensaje.
- `/por-cobrar` lista lo pendiente por motivo y antigüedad. Migración 032: `delivery_attempts`, `delivery_note`, `delivery_failed_at`.

## Secciones nuevas (14/12/2026, ideas tomadas de Flacore y rehechas aquí)
Cada una va aparte, con la estructura de Rompevistos (`src/app/secciones/sections.css`, piezas en `src/components/secciones/kit.tsx`):
- `/mi-dia` (`/api/mi-dia`): lo que toca hoy (despachar, cobrar en agencia, calientes esperando, llamar, ventana 24 h, seguimientos, adelantos). Asesor = solo sus chats.
- `/meta-del-mes` (`/api/meta-del-mes`, tabla `business_goals`): meta en soles, ritmo, proyección. Reglas en `src/lib/goal-rules.ts`.
- `/reportes` (`/api/reportes`): orgánico vs anuncio, horarios, productos, por qué no compraron. Solo ADMIN.
- `/inventario` (`/api/inventario`, tablas `inventory_products` e `inventory_moves`): stock = ingresos − unidades de pedidos no cancelados desde `started_at`. Solo ADMIN.
- `/reparto` (`/api/reparto`): hoja de reparto de Lima por distrito, imprimible y copiable.
- App para celular: `public/manifest.webmanifest` e íconos; abre en `/mi-dia`.

## Lote 2 (14/12/2026): Difusiones, Tienda online y Automatizaciones
- Migración 034: `broadcasts`, `broadcast_recipients`, `shop_settings`, columnas `shop_*` en `knowledge_entries`, `automation_rules`, `automation_runs`.
- `/difusiones` (`/api/difusiones`, `src/lib/broadcasts.ts`, reglas en `src/lib/broadcast-rules.ts`), solo ADMIN. Gratis = solo chats dentro de las 24 h (se revisa otra vez al enviar). Plantilla = exige plantilla aprobada en YCloud, precio por mensaje y aceptar el gasto; si el público con costo crece después de calcular, responde 409. `processBroadcasts()` en `ai-tick`: 20 por minuto, sin envíos de 9 p. m. a 8 a. m. Nunca envía a la etiqueta "No escribir" y por defecto no repite en 7 días. Apagar con `BROADCASTS_ENABLED=false`.
- `/tienda` es pública (en `PUBLIC_PATHS`): solo productos APPROVED con `shop_visible`, foto, video, precio de oferta y `shop_description`; nunca el contenido interno de la ficha. Se configura en `/mi-tienda`. El botón usa `wa.me` con `YCLOUD_WHATSAPP_NUMBER`.
- `/automatizaciones` (`src/lib/automations.ts`, catálogo en `src/lib/automation-rules.ts`): 6 reglas fijas que solo crean `follow_up_tasks` con nota `[Automático]` (no escriben al cliente). Cada 5 min en `ai-tick`, un seguimiento automático abierto por chat, sin repetir el mismo caso (`automation_runs`). Vienen apagadas. Apagar todo con `AUTOMATIONS_ENABLED=false`.

## Envíos Shalom (14/12/2026, traído de Flacore)
- `src/lib/shalom/agencias-data.ts`: 564 sedes de la lista pública de Shalom (`id` = ter_id). `masivo-listas.ts`: nombres EXACTOS de ORIGEN/DESTINO del formato `Formato-Pro-Masivo.xlsx`. `xlsx.ts`: escritor .xlsx sin librerías. Para refrescar las sedes, volver a copiarlas desde Flacore (`scripts/sedes-shalom.mjs`).
- `matchAgency` (`src/lib/shalom/agencias.ts`): al registrar un pedido de provincia (`saveProvinceOrder`), si la agencia se reconoce sin dudas (sede nombrada, o la zona tiene una sola agencia) se guarda `shalom_agency_id` + `shalom_agency_sure` y el voucher usa el nombre oficial; si no, queda "por confirmar". Nunca frena el pedido.
- `/envios-shalom` (`/api/shalom`, `/api/shalom/excel`): elegir la agencia (sugerencias o buscador), agencia de origen y paquete (`shalom_settings`), y descargar el Excel masivo (solo filas con DNI, celular 9XXXXXXXX y agencia confirmada). Migración 035.
- Rastreo automático: pendiente. La página pública de Shalom busca por `ose_id` (número interno, no la guía) y falta confirmar cómo obtenerlo con el N.° de orden y el código.
- **Despacho de provincia (15/12/2026):** paso nuevo `validate` en `.../sales/[saleId]/province`: valida el adelanto SIN escribirle al cliente, guarda `dispatch_date` (migración 036) y pone las etiquetas "Compró" y "Por despachar". El pedido queda en la etapa "Adelanto validado · por despachar" (Pedidos, Mi día, Envíos Shalom y Excel masivo). Después, `advance` = enviado: pide el N.° de orden y manda el voucher (también valida el adelanto si nadie lo hizo antes).

## Temas (15/12/2026)
- `src/components/ThemeLayer.tsx` + `src/app/themes.css`: temas Clásico y Navidad con `html[data-theme]`. Se elige en el menú lateral (abajo) o en el menú del celular, y se guarda en el navegador (localStorage `crm-theme`; sin elección, Navidad del 1/12 al 6/1). `THEME_BOOT` en `<head>` evita el parpadeo.
- Nieve: lienzo con `pointer-events:none` (no bloquea clics), pocos copos lentos, se pausa con la pestaña oculta, se apaga con "❄ Nieve" o si el sistema pide menos movimiento. No sale al imprimir.
- Para un tema nuevo: agregarlo a `THEMES` y sus reglas `html[data-theme="..."]` en `themes.css`.

## Subir campaña a Meta (15/12/2026)
- Página `/subir-campana` (`MetaCampanasView`), API `/api/meta-campanas` (solo ADMIN), libs `meta-campaigns.ts` (Graph API) y `meta-campaign-rules.ts` (reglas puras, test `tests/meta-campaign-rules.test.mjs`). Tabla `meta_campaigns` (migración 037).
- Crea campaña OUTCOME_ENGAGEMENT con presupuesto diario a nivel campaña → conjunto CONVERSATIONS con destino WHATSAPP → creativo (video o imagen, botón WHATSAPP_MESSAGE) → anuncio. **Todo en PAUSED.**
- Activar exige `acceptSpend:true` y `confirmDaily` igual al presupuesto guardado (la pantalla pide escribirlo). Activar, pausar y crear quedan en `crm_audit_log`.
- Variables: `META_ADS_ACCESS_TOKEN` (con **ads_management**), `META_AD_ACCOUNT_ID`, `META_PAGE_ID` (página con el WhatsApp conectado).
- (15/12) Variedad creativa: `src/lib/media-fingerprint.ts` (navegador) saca 4 fotogramas → dHash (huella), JPEG para la IA y miniatura. El servidor calcula SHA-256 del archivo. `compareMedia` marca IDENTICAL (mismo archivo) o SIMILAR (distancia promedio ≤ 10 bits). Crear con un creativo repetido devuelve 409 salvo `allowRepeat=true`. Migración 038.
- Configuraciones guardadas: tabla `meta_campaign_presets` (presupuesto, días, edad, sexo, lugares, tipo, IA automática, indicaciones, ⭐ por defecto). Acciones `savePreset`/`deletePreset`.
- IA: acción `ai` (fotogramas + nombre de campaña + ficha del producto si el nombre lo menciona + textos recientes para no repetir). Si se deja vacío el título o el texto y "IA automática" está activa, se completa solo lo vacío antes de crear. Prompt en `adCopyPrompt` (no inventar precios/garantías).
- (15/12) Testeo vs escala: `meta_campaigns.purpose` TEST|SCALE, `post_id`, `source_campaign_id` (migración 039). Acción `scale` crea campaña → conjunto → creativo con `object_story_id` (la publicación del ganador, conserva likes/comentarios) → anuncio, todo en pausa. El Post ID sale del anuncio (`creative.effective_object_story_id`) o se pega a mano (`parsePostId` acepta "PAGINA_POST", solo el número o el enlace).
- Resultados por anuncio (`adsResults`, caché 5 min): gasto, chats iniciados, costo por chat, CTR. `bestTests` ordena testeos con ≥ 3 chats por menor costo por chat (🏆 = el mejor). Las configuraciones guardadas también recuerdan si son de testeo o de escala.

## Cuentas publicitarias (16/12/2026)
- Página `/cuentas-meta` (`CuentasMetaView`), API `/api/meta-cuentas` (GET lista + supervisión, `?detectar=1`; POST agregar; PUT editar; DELETE quitar solo del CRM). Lib `meta-accounts.ts`. Tabla `meta_ad_accounts` (migración 040): nicho, página, dueño MINE/STUDENT, modo MANAGE/READ. La principal (variables de EasyPanel) se agrega sola con `is_main`.
- Todas las cuentas usan el mismo token (usuario del sistema). La cuenta de un alumno se ve cuando él la comparte con tu portafolio como socio y tú la asignas al usuario del sistema. Modo READ: el API rechaza crear/escalar/activar/pausar.
- Subir campaña trabaja por cuenta: selector arriba (`?cuenta=act_…`, recordado en localStorage), `meta_campaigns.ad_account_id` (NULL = principal), filtro de repetidos por cuenta.

## Auditoría de estructura (dic 2026)
- **Menú:** un solo lugar, `src/lib/nav.ts` (grupos Ventas y envíos · Catálogo y tienda · Vendedor IA y mensajes · Anuncios Meta · Anuncios TikTok · Clientes y resultados). La barra lateral y la hoja del celular se dibujan desde ahí; `tests/money-login.test.mjs` revisa que cada enlace tenga su página.
- **Dinero:** `formatMoney(valor, { currency, decimals })` en `src/lib/money.ts`. No crear formateadores nuevos en las vistas.
- **Permisos:** `adminOnly(request)` en `src/lib/auth.ts` para acciones que cambian lo que vende el bot o gastan dinero. La base de conocimiento (crear, editar, subir imágenes) es solo de administradores.
- **Login:** `src/lib/login-guard.ts` bloquea 15 min tras 5 intentos fallidos por IP y correo.
- **Accesibilidad:** foco visible con teclado, botones que se hunden al presionar y `prefers-reduced-motion` global, al final de `globals.css`.
- **Enviar datos desde pantallas:** `sendJson(url, body?, { method, fallback })`, `sendForm(url, formData)` y `sendWithCostCheck(url, body, confirm)` en `src/lib/api-client.ts`. Nunca lanzan error: devuelven `{ ok, status, data, error }` con el mensaje listo para mostrar (sin internet: "Sin conexión con el CRM…"). `sendWithCostCheck` pregunta antes de reenviar un mensaje de WhatsApp con costo (409 + `costWarning`). No usar `fetch` con `method` directo en las vistas.
- **Telegram (confirmar Yapes y enviar guías):** `src/lib/telegram.ts` + webhook público `/api/telegram/webhook` (valida `X-Telegram-Bot-Api-Secret-Token`, derivado de AUTH_SECRET) + `/api/telegram` (Configuración: conectar con enlace de un solo uso, desconectar). Env: `TELEGRAM_BOT_TOKEN`. Cuando la IA registra una captura de provincia (`registerProvincePaymentProof`), `notifyPaymentProof` manda la foto con botones a admins y al asesor asignado. Los botones usan los mismos pasos que el CRM: `src/lib/province-steps.ts` (`runProvinceStep`, `previewProvinceMessage`, `markProofNotReceived`). Antes de escribir al cliente, el bot muestra el mensaje exacto y pide "📤 Enviar al cliente"; si tiene costo de WhatsApp, pregunta otra vez. Reglas puras y pruebas: `telegram-rules.ts`, `tests/telegram.test.mjs`. Migración 041.
- **Arreglos por auditoría de 50 chats de anuncios (dic 2026):** fotos/videos del catálogo se suben una vez a YCloud y se envían por id (`mediaRef` en `ycloud.ts`, tabla `whatsapp_media_cache`, migración 042; si falla, va por enlace); una foto solo cuenta como enviada si WhatsApp confirmó la entrega, y el "te la compartí más arriba" solo sale si el cliente habla de la foto; el showcase reintenta una vez. Reglas puras en `src/lib/reply-guards.ts` (tests en `tests/reply-guards.test.mjs`): JSON roto del modelo nunca llega al cliente, cancelaciones ("no voy a poder comprarlo") se agradecen y pasan al asesor con etiqueta "Quiere cancelar", rebaja/precio por cantidad va al asesor (no es compra), colores que el producto no tiene se corrigen con los reales, no hay doble presentación, cierres variados. En escalado por pregunta de venta ya no se habla de "reclamo" ni se pide número de pedido.
- **Producto por anuncio:** si el cliente aún no habló de ningún producto, `createGeminiReply` toma el producto del anuncio de Meta del que llegó (`productFromAd` en `agent-context.ts`, por el `referral_headline` de la conversación; con un solo producto aprobado, ese). Si el cliente nombra otro producto o pide el catálogo, manda lo que dice el cliente. Colores: "black"/"negro" y "white"/"blanco" cuentan como el mismo (`reply-guards.ts`).
- **Agencias Shalom ofrecidas al cliente:** `src/lib/agency-offer.ts` + reglas puras en `shalom/agencias.ts` (`agencyChoicesFor`, `agencyOptionsText`, `pickAgency`, `isLimaMetroText`; tests en `tests/shalom-ofrecer.test.mjs`). Cuando el cliente de provincia dice su ciudad, la IA le muestra las agencias de ahí numeradas (o le pide el distrito si hay más de 8; si hay una sola, pide "sí"); al elegir queda en `shalom_agency_offers` (migración 043) y `tryRegisterLimaOrder` la usa como agencia confirmada. Si el pedido ya se registró sin agencia exacta, las opciones van justo después del voucher y la elección actualiza el pedido. Lima/Callao nunca reciben opciones de Shalom.

## Campaña del marketero (1-1-4)
- Subir campaña → “🎯 Campaña del marketero”: 1 campaña OUTCOME_SALES (CBO) → 1 conjunto (WhatsApp, MESSAGING_PURCHASE_CONVERSION; si Meta lo rechaza, CONVERSATIONS) → hasta 4 anuncios. Más videos = más campañas “Nombre 2”, “Nombre 3”.
- Tablas: `meta_campaign_groups` (migración 044) + `meta_campaigns.group_id/structure`. Activar/pausar actúa sobre todo el grupo.
- Flujo: `mkStart` (JSON) crea campaña+conjunto; luego un `mkAd` (multipart) por video, desde el navegador, para no pasar el tiempo límite. Videos de Drive: `driveList` + descarga en el servidor (solo enlaces públicos que pega el usuario).
- Creativo: bienvenida + mensaje predefinido (`page_welcome_message`), sin mejoras Advantage+ ni multianunciante; si Meta rechaza alguna opción se reintenta sin ella. Todo EN PAUSA.

## IA por nicho (tienda)
- `knowledge_entries.niche` (NULL = todos los nichos), `conversations.niche` y `meta_ad_accounts.niche` (migración 045). Nicho = texto (“Juguetes”, “Belleza”), se compara sin tildes ni mayúsculas.
- Nicho del chat: el del producto del que habla → el guardado → el de la cuenta publicitaria del anuncio (`src/lib/niche-ad.ts`: anuncio → cuenta → nicho). Con nicho, la IA solo ve reglas generales + las de su nicho y solo ofrece productos de su nicho (`src/lib/niches.ts`).
- Seguimiento: las plantillas de promoción (24/36/48 h) solo para Juguetes o sin nicho (`promosAllowed` en `followup-steps.ts`).
- Subidas grandes: `experimental.middlewareClientMaxBodySize: "220mb"` en next.config (el middleware cortaba a 10 MB). Reintentar la campaña del marketero reusa su campaña/conjunto (`groupId` en cada video).

## Notificaciones push (celular)
- `src/lib/push.ts`: `notify(kind, {title, body, url?}, conversationId)` dispara y olvida; `{cliente}` en el título se cambia por el nombre. Admin recibe todo; asesor solo sus chats asignados.
- Claves VAPID: se generan solas en `push_keys` (migración 046). No van en EasyPanel ni se muestran.
- Eventos: chat nuevo y mensaje en chat atendido por persona (webhook ycloud), pedido nuevo (lima-order), pedido de asesor y comprobante de pago (ai-queue).
- `public/sw.js` es público en el middleware. El botón está en Mi día (compacto) y en Configuración (`PushToggle`). En iPhone solo funciona con el CRM agregado a inicio.

## TikTok (26/12/2026)
- Página `/tiktok` (`TikTokView`), API `/api/tiktok` (solo ADMIN), libs `tiktok-ads.ts` (Marketing API v1.3, endpoints `smart_plus/*`) y `tiktok-rules.ts` (reglas puras, test `tests/tiktok.test.mjs`). Migración 053: `tiktok_campaigns`, `tiktok_videos`, `tiktok_settings`.
- El usuario solo pone videos, la foto y (si quiere) cambia el mensaje. Lo demás copia la campaña modelo "pestañas etiketa": LEAD_GENERATION → grupo CONVERSATION a WhatsApp, presupuesto diario en el grupo, Perú 18+, segmentación automática, solo TikTok, comentarios sí, descargar/compartir no → un anuncio con todos los videos, tarjeta de visualización y SHOP_NOW.
- El modelo se lee de TikTok en cada creación (`readTemplate`, caché 10 min): de ahí salen WhatsApp, conjunto de eventos, público y cuenta de TikTok. Si no se encuentra, se usan los valores fijos de `adgroupBody` y el WhatsApp de "Valores por defecto".
- Flujo: `start` (foto) → `video` (uno por llamada) → `finish` (crea todo en DISABLE). `finish` se puede reintentar: usa `request_id` y los ids guardados para no duplicar. Activar exige `acceptSpend:true` y `confirmDaily` igual al presupuesto.
- Foto: el navegador la deja en 750 × 421 px (medida que exige TikTok) y menos de 2 MB. Los videos salen como "solo anuncio" (no aparecen en el perfil).
- Variables: `TIKTOK_ACCESS_TOKEN`, `TIKTOK_ADVERTISER_ID`, opcional `TIKTOK_TEMPLATE_CAMPAIGN_ID`.
- Ojo: con `AI_ONLY_META_ADS` activo, la IA no contesta sola los chats que llegan de TikTok.
- Videos de tu cuenta (Spark): "♪ Elegir de mi cuenta de TikTok" lista `identity/video/get` de la cuenta vinculada (`listTikTokPosts`, GET `/api/tiktok?posts=1&cursor=`); acción `post` guarda `item_id` + `identity_id` en `tiktok_videos` (migración 054, `video_id` NULL). `adBody` usa `tiktok_item_id` con la misma identidad; `dark_post_status` solo si hay videos subidos. Con nombre personalizado (CUSTOMIZED_USER) no se pueden usar publicaciones.
- Conectar TikTok desde el CRM: App ID + Secret (EasyPanel `TIKTOK_APP_ID`/`TIKTOK_APP_SECRET` o guardados cifrados en `tiktok_auth`, migración 055) → acción `connectUrl` → TikTok `portal/auth` → `/api/tiktok/callback` (pública, protegida por `state` de un solo uso en `tiktok_oauth_states`, 15 min) → `oauth2/access_token` → token cifrado. `tiktokCredentials()` (async) usa `TIKTOK_ACCESS_TOKEN` de EasyPanel si existe; si no, el guardado. Redirect URL = `APP_BASE_URL` + `/api/tiktok/callback`.

## App de entregas y rol Motorizado (27/12/2026)
- `/entregas` (`EntregasView.tsx`, `entregas.css`): pantalla para celular con los pedidos de Lima contra entrega. Navegación Hoy / Ayer / otro día, se actualiza sola cada 15 s, botones «Salí a entregar», «Entregado y cobrado» (confirma el monto y pasa el pedido a Pagado) y «No se pudo entregar» (pide motivo). Guarda la ubicación GPS (si el celular la da) en `crm_audit_log` y manda un aviso push «Entrega confirmada». Usa `/api/reparto?all=1` (incluye entregados del día) y `POST /api/orders/[id]/delivery`.
- Rol `COURIER` (migración 056): se crea en Configuración → Usuarios → rol «Motorizado»; entra con un **usuario** (3–30 letras/números, sin @) y contraseña. `middleware.ts` solo le deja abrir `/entregas`, `/api/reparto`, `/api/auth/*` y el endpoint de entrega; todo lo demás lo manda a `/entregas` (páginas) o responde 403 (API). Ve todos los pedidos de Lima contra entrega.
