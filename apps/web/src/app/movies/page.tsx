"use client";
import { Guard, Page } from "@/components/Guard";
import { CatalogBrowser } from "@/components/CatalogBrowser";
export default function MoviesPage() { return <Guard><Page title="Movies"><CatalogBrowser type="MOVIE" /></Page></Guard>; }
