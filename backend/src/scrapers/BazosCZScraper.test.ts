import { describe, it, expect } from 'vitest';
import { BazosCZScraper } from './BazosCZScraper.js';

const HTML = `
<div class="inzeraty inzeratyflex">
  <div class="obrazek"><img src="/img/honor.jpg"></div>
  <h2 class="nadpis"><a href="/inzerat/10/honor-magic.php">Honor Magic 8 Pro 512GB</a></h2>
  <div class="popis">Prodám, záruka.</div>
  <div class="inzeratycena">18 000 Kč</div>
  <div class="inzeratylok">Praha 4143 00</div>
  <div class="velikost10">- [21.12. 2026]</div>
</div>
<div class="inzeraty inzeratyflex">
  <h2 class="nadpis"><a href="/inzerat/11/koupim-iphone.php">Koupím iPhone 13</a></h2>
  <div class="popis">Hledám.</div>
  <div class="inzeratycena">10 000 Kč</div>
  <div class="inzeratylok">Brno602 00</div>
  <div class="velikost10">- [21.12. 2026]</div>
</div>`;

describe('BazosCZScraper.parseAds', () => {
  it('obrázek z obalu, normalizovaná lokalita, značka Honor, typ podle obsahu', async () => {
    const scraper = new BazosCZScraper();
    // I když se parsuje jako poptávkový výpis, Honor inzerát je nabídka.
    const ads = await scraper.parseAds(HTML, 'poptavka');
    expect(ads).toHaveLength(2);
    expect(ads[0]?.brand).toBe('Honor');
    expect(ads[0]?.ad_type).toBe('nabidka');
    expect(ads[0]?.image_url).toBe('https://mobil.bazos.cz/img/honor.jpg');
    expect(ads[0]?.location).toBe('Praha 4, 143 00');
    expect(ads[1]?.brand).toBe('Apple');
    expect(ads[1]?.ad_type).toBe('poptavka');
    expect(ads[1]?.location).toBe('Brno, 602 00');
  });
});
