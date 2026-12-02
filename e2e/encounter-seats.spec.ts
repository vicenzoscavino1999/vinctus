import { expect, test } from '@playwright/test';
import { loginWithSeedUser, prepareOnboardingState } from './helpers/session';

test('a released seat can be booked from the open sheet and a private event stays visible to its guests', async ({
  page: host,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  const bob = await browser.newPage({ baseURL });
  const carla = await browser.newPage({ baseURL });
  const title = 'Reservas ' + Date.now();
  try {
    await Promise.all([host, bob, carla].map(prepareOnboardingState));
    await Promise.all([
      loginWithSeedUser(host, 'alice'),
      loginWithSeedUser(bob, 'bob'),
      loginWithSeedUser(carla, 'carla'),
    ]);
    await host.goto('/projects');
    await host.getByRole('button', { name: 'Publicar encuentro' }).click();
    const create = host.getByRole('dialog', { name: 'Publicar encuentro' });
    await create.getByPlaceholder(/Simposio/).fill(title);
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await create
      .locator('input[type=datetime-local]')
      .first()
      .fill(tomorrow + 'T15:00');
    await create.locator('input[type=number]').fill('2');
    await create.getByRole('button', { name: 'Publicar', exact: true }).click();
    await expect(create).toBeHidden();
    await bob.goto('/projects');
    await bob.getByRole('button', { name: title, exact: true }).click();
    await bob.getByRole('button', { name: 'Unirme', exact: true }).click();
    const cancel = bob.getByRole('button', { name: 'Cancelar asistencia' });
    await expect(cancel).toBeVisible();
    await carla.goto('/projects');
    await carla.getByRole('button', { name: title, exact: true }).click();
    const reserve = carla.getByRole('button', { name: 'Comprobar plaza y reservar' });
    await expect(reserve).toBeEnabled();
    await reserve.click();
    await expect(carla.getByText('Aforo completo.', { exact: true })).toBeVisible();
    await cancel.click();
    await expect(bob.getByRole('button', { name: 'Unirme', exact: true })).toBeVisible();
    await reserve.click();
    await expect(carla.getByRole('button', { name: 'Cancelar asistencia' })).toBeVisible();

    await host.getByRole('button', { name: title, exact: true }).click();
    await host.getByRole('button', { name: 'Editar', exact: true }).click();
    const edit = host.getByRole('dialog', { name: 'Editar encuentro' });
    await edit.locator('input[type=number]').fill('1');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(edit.getByText(/El aforo mínimo es 2/)).toBeVisible();
    await edit.locator('input[type=number]').fill('2');
    await edit.locator('select').selectOption('private');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(edit).toBeHidden();
    await carla.goto('/projects');
    await carla.getByRole('button', { name: title, exact: true }).click();
    await expect(carla.getByRole('button', { name: 'Cancelar asistencia' })).toBeVisible();
    await bob.goto('/projects');
    await expect(bob.getByRole('button', { name: 'Publicar encuentro' })).toBeVisible();
    await expect(bob.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  } finally {
    await Promise.all([bob.close(), carla.close()]);
  }
});
