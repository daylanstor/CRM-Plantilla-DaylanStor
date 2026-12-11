-- Aclara que el monto restante se paga cuando el paquete llega a la agencia Shalom de la provincia de destino.
UPDATE knowledge_entries SET version = version + 1, updated_at = now(),
  content = replace(content, '4️⃣ Cuando tu pedido llegue a la agencia, te cobramos el monto restante.',
                             '4️⃣ Cuando tu paquete llegue a la agencia Shalom de tu provincia de destino, pagas el monto restante.')
WHERE title = 'Cobertura de entrega' AND content LIKE '%4️⃣ Cuando tu pedido llegue a la agencia, te cobramos el monto restante.%';

UPDATE knowledge_entries SET version = version + 1, updated_at = now(),
  content = replace(content, 'el monto restante se paga cuando el pedido llega a la agencia Shalom.',
                             'el monto restante se paga cuando el paquete llega a la agencia Shalom de su provincia de destino.')
WHERE title = 'Medios de pago' AND content LIKE '%el monto restante se paga cuando el pedido llega a la agencia Shalom.%';
