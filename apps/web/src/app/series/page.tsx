"use client";
import { Guard, Page } from "@/components/Guard";
import { CatalogBrowser } from "@/components/CatalogBrowser";
export default function SeriesPage() { return <Guard><Page title="Series"><CatalogBrowser type="SERIES" /></Page></Guard>; }
