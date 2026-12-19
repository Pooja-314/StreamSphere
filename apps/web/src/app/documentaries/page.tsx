"use client";
import { Guard, Page } from "@/components/Guard";
import { CatalogBrowser } from "@/components/CatalogBrowser";
export default function DocumentariesPage() { return <Guard><Page title="Documentaries"><CatalogBrowser type="DOCUMENTARY" /></Page></Guard>; }
