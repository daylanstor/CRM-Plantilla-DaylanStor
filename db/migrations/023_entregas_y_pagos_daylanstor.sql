-- Entregas y pagos aprobados por el negocio (pedido del dueño, 11/12/2026).
-- Se publican en categoría REGLAS para que la IA las tenga siempre presentes.

UPDATE knowledge_entries SET status = 'APPROVED', category = 'REGLAS', version = version + 1, updated_at = now(),
  content = $$🚚 ENTREGAS EN LIMA (motorizado)
- 🎁 El envío es GRATIS: ya está incluido en tu compra.
- 🕚 Horario de entrega: de 11:00 a. m. a 6:00 p. m.
- 📞 El motorizado se contactará contigo para coordinar la entrega.
- 💵 Pagas al recibir tu pedido (pago contra entrega).

📦 ENVÍOS A PROVINCIA (agencia Shalom)
1️⃣ Haces un adelanto de S/ 30 por Yape y envías la captura por este chat.
2️⃣ Alistamos tu pedido y lo enviamos el MISMO DÍA. 🚀
3️⃣ Te enviamos el voucher de envío por este chat. 🧾
4️⃣ Cuando tu pedido llegue a la agencia, te cobramos el monto restante.
5️⃣ Te enviamos el código de Shalom. 🔢
6️⃣ Completado tu pago, te damos la clave para que retires tu pedido en la agencia. 🔑

Si el cliente pregunta por envíos, explícale solo la parte que le corresponde (Lima o provincia), de forma ordenada y con emojis. Si no dice dónde está, pregúntale si es de Lima o de provincia.$$
WHERE title = 'Cobertura de entrega';

INSERT INTO knowledge_entries (title, category, content, status)
SELECT 'Medios de pago', 'REGLAS', $$💜 PAGO POR YAPE
- 📱 Número: 905930826
- 👤 A nombre de: Claudia Gir.
- 📸 Después de yapear, el cliente debe enviar la captura del pago por este chat.

💵 Lima: pago contra entrega, al recibir el pedido.
📦 Provincia: adelanto de S/ 30 por Yape; el monto restante se paga cuando el pedido llega a la agencia Shalom.

Da el número de Yape cuando el cliente vaya a pagar o lo pida, y recuérdale siempre enviar la captura por este chat. No confirmes un pago como recibido: eso lo verifica un asesor.$$, 'APPROVED'
WHERE NOT EXISTS (SELECT 1 FROM knowledge_entries WHERE title = 'Medios de pago');
