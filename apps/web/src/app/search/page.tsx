"use client";
import { Guard, Page } from "@/components/Guard";
import { CatalogBrowser } from "@/components/CatalogBrowser";
export default function SearchPage() { return <Guard><Page title="Search & filter"><CatalogBrowser showSearch /></Page></Guard>; }
