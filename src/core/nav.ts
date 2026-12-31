import { useRouter, type Href } from 'expo-router';
import { useMemo } from 'react';

export function asHref(path: string): Href {
  return path as Href;
}

export interface Nav {
  push: (path: string) => void;
  replace: (path: string) => void;
  back: () => void;
}

/** Small wrapper around expo-router that accepts plain path strings. */
export function useNav(): Nav {
  const router = useRouter();
  return useMemo<Nav>(
    () => ({
      push: (path: string) => router.push(asHref(path)),
      replace: (path: string) => router.replace(asHref(path)),
      back: () => {
        if (router.canGoBack()) router.back();
        else router.replace(asHref('/(app)/dashboard'));
      },
    }),
    [router]
  );
}

export function customerPath(id: number | 'new'): string {
  return `/(app)/customer/${id}`;
}

export function productPath(id: number | 'new'): string {
  return `/(app)/product/${id}`;
}

export function invoicePath(id: number | 'new'): string {
  return `/(app)/invoice/${id}`;
}

export function returnPath(id: number | 'new'): string {
  return `/(app)/return/${id}`;
}

export function inventoryPath(id: number): string {
  return `/(app)/inventory/${id}`;
}
