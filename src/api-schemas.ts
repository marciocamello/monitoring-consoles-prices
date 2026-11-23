import { z } from "zod";
import { allProducts, models, stores, type Model } from "./catalog.js";

const storeId = z.string().refine(id => stores.some(store => store.id === id), "Loja inválida");
const productId = z.string().refine(id => allProducts.some(product => product.id === id), "Produto inválido");
export const checkInput = z.object({ store: storeId.optional() }).strict();
export const storeInput = z.object({ id: storeId, enabled: z.boolean(), minutes: z.number().int().min(10).max(1440) }).strict();
export const preferencesInput = z.object({
  notifications: z.boolean(), windows: z.boolean(), telegram: z.boolean(),
  thresholds: z.record(z.enum(Object.keys(models) as Model[]), z.number().int().min(1).max(1000000).nullable()),
}).strict();
export const historyInput = z.object({ product: productId, before: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
