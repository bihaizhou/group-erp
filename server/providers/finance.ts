import type { Application } from '@nocobase/app-server/application';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { ServiceProvider } from '@nocobase/service-provider';
import { settingsActions } from './settings-actions.js';

export default class FinanceProvider extends ServiceProvider<Application> {
  public readonly name = 'group-erp/finance';

  public override async boot() {
    const authz = this.app.container.resolve(authorizationToken);
    authz.ui.sections.add({
      name: 'group-erp.finance',
      title: { key: 'finance.title', ns: 'group-erp' },
      parent: 'business',
    });
    authz.settings.add({
      id: 'finance',
      title: { key: 'finance.settings', ns: 'group-erp' },
      actions: settingsActions(['read', 'manage', 'approve', 'readAll']),
    });
    authz.ui.place(
      { type: 'settings', id: 'finance' },
      { section: 'group-erp.finance' },
    );
  }
}
