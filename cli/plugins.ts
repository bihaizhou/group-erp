import {
  defineCliPlugin,
  defineCliPlugins,
  type AppCliPlugins,
} from '@nocobase/app-cli';
import foundation from '@nocobase/app-plugin-foundation/cli';
import scheduler from '@nocobase/app-plugin-scheduler/cli';
import agents from '@nocobase/app-plugin-agents/cli';

// Array order is command registration order. A plugin contributes its commands
// by appearing in this list; removing its entry and its import removes them.
const cliPlugins: AppCliPlugins = defineCliPlugins([
  scheduler,
  foundation,
  agents,
  defineCliPlugin({
    packageName: '@group-erp/deployment',
    buildHooks: {
      afterBuild: [
        {
          label: 'Verify production authorization patches',
          command: ['node', 'scripts/verify-runtime-patches.mjs'],
        },
      ],
    },
  }),
]);

export default cliPlugins;
