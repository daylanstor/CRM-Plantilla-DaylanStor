-- IA por nicho (tienda): cada producto o regla puede ser de un nicho (Juguetes, Belleza…) o de todos (NULL).
-- El chat toma el nicho del producto del que habla o de la cuenta publicitaria del anuncio del que llegó.
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS niche text;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS niche text;
-- Lo que ya existía es de juguetes: el producto y las promociones del seguimiento (pilas del control remoto).
UPDATE knowledge_entries SET niche='Juguetes' WHERE niche IS NULL AND (category='PRODUCTO' OR title='Promociones de seguimiento');
UPDATE meta_ad_accounts SET niche='Juguetes' WHERE niche IS NULL AND is_main;
