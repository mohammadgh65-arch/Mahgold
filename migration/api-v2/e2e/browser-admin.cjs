  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('محصول دریافت شد'));
  assert.equal(productWrite.method(), 'POST');
  assert.equal(productWrite.headers()['x-csrf-token'], 'catalog-csrf-token');
  assert.equal(productWrite.headers()['x-admin-step-up'], 'C'.repeat(43));
  assert.equal(productWrite.postDataJSON().pricing_mode, 'manual');
  assert.equal(productWrite.postDataJSON().category, 'انگشتر');
  await page.close();
});

test('legacy content editor URL redirects to the canonical independent editor without filesystem lookup', async () => {
  const page = await browser.newPage();
  const response = await page.goto(BASE_URL + '/admin-site-content');
  assert.equal(response.status(), 200);
  assert.ok(page.url().endsWith('/admin/site-content-editor'));
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  await page.getByRole('heading', { name: 'مدیریت محتوای فروشگاه' }).waitFor();
  await page.getByLabel('ایمیل مدیر').waitFor();
  await page.close();
});
