-- Promociones del seguimiento automático (pedido del dueño, 11/12/2026).
-- En REGLAS para que la IA las respete si el cliente responde a una de ellas.
INSERT INTO knowledge_entries (title, category, content, status)
SELECT 'Promociones de seguimiento', 'REGLAS', $$🎁 PROMOCIONES DEL SEGUIMIENTO AUTOMÁTICO
Solo valen para el cliente que las recibió en este chat (mensajes automáticos a las 24, 36 y 48 horas):
- ⏰ 24 horas: 5 % de descuento.
- 🛵 36 horas: delivery gratis a cualquier parte de Lima. Para provincia: las pilas del control remoto van gratis, para que el niño juegue apenas lo reciba. 🔋
- 💛 48 horas: 10 % de descuento.

Reglas:
- No ofrezcas estas promociones por iniciativa propia: solo respeta la que ya aparece en el historial del chat.
- Si el cliente pregunta si los descuentos se acumulan, o pide otro descuento, no lo confirmes: un asesor lo revisa.
- El precio final con descuento lo confirma un asesor junto con el pedido.$$, 'APPROVED'
WHERE NOT EXISTS (SELECT 1 FROM knowledge_entries WHERE title = 'Promociones de seguimiento');
