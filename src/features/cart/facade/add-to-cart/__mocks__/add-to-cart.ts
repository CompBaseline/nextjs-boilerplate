import { fn } from "storybook/test";

import type { AddToCartState } from "../form-state";

/**
 * カタログでの [addToCartAction](../add-to-cart.ts)。
 *
 * @returns 常に成功として解決する `AddToCartState`。
 */
export const addToCartAction = fn(
  (): Promise<AddToCartState> => Promise.resolve({ status: "success", value: undefined }),
).mockName("addToCartAction");
