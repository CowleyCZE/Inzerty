/**
 * BazosCZScraper - Implementace scraperu pro Bazoš.cz
 * 
 * Struktura:
 * - Nabídky: https://mobil.bazos.cz/<kategorie>/
 * - Poptávky: https://mobil.bazos.cz/<kategorie>/?hledat=<dotaz>
 */

import * as cheerio from 'cheerio';
import { type Ad, type AdSource } from '../../../types.js';
import { BaseScraper } from './BaseScraper.js';
import { classifyAdType, normalizeLocation } from '../utils/ad-classification.js';

export class BazosCZScraper extends BaseScraper {
  constructor() {
    super('bazos_cz', 'https://mobil.bazos.cz', {
      categories: {
        nabidka: buildBazosPages('/mobily/'),
        poptavka: buildBazosSearchPages('/mobily/'),
      },
      selectors: {
        adList: '.inzeraty.inzeratyflex',
        adItem: '.inzeraty.inzeratyflex',
        title: '.nadpis a',
        price: '.inzeratycena',
        link: '.nadpis a',
        description: '.popis',
        location: '.inzeratylok',
        date: '.velikost10',
        image: '.obrazek',
      },
      scrapingOptions: {
        delay: 2000,
        jitter: 1000,
        maxPages: 20,
        maxAdsPerType: 50,
        stopOnKnownAd: true,
        userAgents: [],
      },
    });
  }

  /**
   * Parseování inzerátů z HTML
   */
  async parseAds(html: string, adType: 'nabidka' | 'poptavka'): Promise<Ad[]> {
    const $ = cheerio.load(html);
    const ads: Ad[] = [];

    $('.inzeraty.inzeratyflex').each((_, element) => {
      try {
        const $el = $(element);
        const $a = $el.find('.nadpis a').first();

        const title = $a.text().trim();
        const url = $a.attr('href') || '';
        if (!title || !url) {
          return;
        }

        const fullUrl = url.startsWith('http') ? url : `https://mobil.bazos.cz${url}`;

        let price = $el.find('.inzeratycena').text().trim() || '';
        if (!price) {
          const popis = $el.find('.popis').text().trim();
          const priceMatch = popis.match(/(\d+(?:[\s.,]\d+)*)\s*(?:Kč|CZK|€|EUR)?/i);
          price = priceMatch?.[1]?.replace(/[\s.,]/g, '') || '0';
        }

        const locationText = $el.find('.inzeratylok').text().trim();

        const datePosted = $el.find('.velikost10').text().trim() || new Date().toISOString();

        const descriptionText = $el.find('.popis').text().trim() || '';

        const imageUrl =
          $el.find('.obrazek').attr('src') ||
          $el.find('.obrazek img').attr('src') ||
          $el.find('.obrazek img').attr('data-src') ||
          $el.find('img').attr('src') ||
          $el.find('img').attr('data-src') ||
          '';
        const fullImageUrl = imageUrl && imageUrl.startsWith('http')
          ? imageUrl
          : imageUrl ? `https://mobil.bazos.cz${imageUrl}` : '';

        // ID z URL
        const urlParts = fullUrl.split('/');
        const filename = urlParts[urlParts.length - 1] ?? '';
        const match = filename.match(/(\d+)/);
        const id = match ? match[1] : fullUrl;

        // Značka - extrahovat z titulku
        const brand = this.extractBrand(title);

        const ad: Ad = {
          id: id || fullUrl,
          title: title || '',
          price: price || '0',
          location: normalizeLocation(locationText),
          description: descriptionText || '',
          date_posted: datePosted || new Date().toISOString(),
          url: fullUrl,
          image_url: fullImageUrl || '',
          ad_type: classifyAdType(title, descriptionText, adType),
          brand,
          scraped_at: new Date().toISOString(),
          views: '0',
          is_top: $el.hasClass('inzerat_top') || false,
          link: fullUrl,
          source: 'bazos_cz',
          external_id: id || fullUrl,
        };

        ads.push(ad);
      } catch (error) {
        console.error('[BazosCZScraper] Error parsing ad:', error);
      }
    });

    return ads;
  }

  /**
   * Extrakce značky z titulku
   */
  protected extractBrand(title: string): string {
    const patterns: Array<[RegExp, string]> = [
      [/\bhonor\b/i, 'Honor'],
      [/\bhuawei\b/i, 'Huawei'],
      [/\bapple\b|\biphone\b/i, 'Apple'],
      [/\bsamsung\b|\bgalaxy\b/i, 'Samsung'],
      [/\bxiaomi\b|\bredmi\b|\bpoco\b/i, 'Xiaomi'],
      [/\bgoogle\b|\bpixel\b/i, 'Google'],
      [/\bsony\b|\bxperia\b/i, 'Sony'],
      [/\bmotorola\b|\bmoto\b/i, 'Motorola'],
      [/\boneplus\b/i, 'OnePlus'],
      [/\boppo\b/i, 'Oppo'],
      [/\brealme\b/i, 'Realme'],
      [/\bnokia\b/i, 'Nokia'],
      [/\bnothing\b/i, 'Nothing'],
      [/\bfairphone\b/i, 'Fairphone'],
      [/\basus\b/i, 'Asus'],
      [/\bblackview\b/i, 'Blackview'],
      [/\bulefone\b/i, 'Ulefone'],
      [/\bdoogee\b/i, 'Doogee'],
    ];
    for (const [pattern, brand] of patterns) {
      if (pattern.test(title)) return brand;
    }
    return 'Ostatní';
  }

  /**
   * Kontrola známého inzerátu podle URL
   */
  protected isKnownAd(ad: Ad): boolean {
    return this.hasSeenUrl(ad.url);
  }
}

const buildBazosPages = (path: string): string[] => {
  const pages = [path];
  for (let offset = 20; offset <= 100; offset += 20) {
    pages.push(`${path.replace(/\/$/, '')}/${offset}/`);
  }
  return pages;
};

const buildBazosSearchPages = (path: string): string[] => {
  const keywords = ['koupim', 'shanim', 'hledam'];
  const pages: string[] = [];

  for (const keyword of keywords) {
    pages.push(`${path}?hledat=${keyword}&rubriky=mobil&hlokalita=&humkreis=25&cenaod=&cenado=&Submit=Hledat&order=&crp=&kitx=ano`);
    for (let offset = 20; offset <= 100; offset += 20) {
      pages.push(`${path.replace(/\/$/, '')}/${offset}/?hledat=${keyword}&rubriky=mobil&hlokalita=&humkreis=25&cenaod=&cenado=&Submit=Hledat&order=&crp=&kitx=ano`);
    }
  }

  return pages;
};
