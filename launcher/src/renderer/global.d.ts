import type { AtriumApi } from "../shared/types";

declare global {
  interface Window { atrium: AtriumApi }
}
export {};
