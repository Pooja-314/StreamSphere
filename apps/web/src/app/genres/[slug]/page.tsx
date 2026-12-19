"use client";
import { use } from "react";
import { Guard, Page } from "@/components/Guard";
import { CatalogBrowser } from "@/components/CatalogBrowser";
export default function GenrePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <Guard><Page title={slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}><CatalogBrowser genre={slug} /></Page></Guard>;
}
