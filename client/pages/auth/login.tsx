import { useContext, useEffect, useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import { apiClientToken, ClientApplicationContext } from '@nocobase/app-client';
import {
  usePasswordResetCapability,
  useSignUpAvailable,
} from '@nocobase/app-plugin-authentication/client';
import { usePasswordLogin } from '@nocobase/app-plugin-authentication/client/actions';
import { useTranslation } from '@nocobase/i18n/client';
import { MessageSquare } from 'lucide-react';

import { PasswordLoginForm } from '#extensions/nocobase-auth-forms/password-login-form';
import { AuthMethods } from '#extensions/nocobase-auth-methods/auth-methods';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { safeReturnTo } from '#lib/return-to';

import { AuthPage } from './shared.js';

interface DingtalkPublicConfig {
  enabled: boolean;
  enableSso: boolean;
  corpId: string;
  oauthReady: boolean;
  jsapiReady: boolean;
}

const DINGTALK_ERROR_MAP: Record<string, string> = {
  missing_code: 'enterprise.dingtalk.loginErrorMissing',
  invalid_state: 'enterprise.dingtalk.loginErrorState',
  exchange_failed: 'enterprise.dingtalk.loginErrorExchange',
  unbound_account: 'enterprise.dingtalk.loginErrorUnbound',
};

export default function LoginPage(): ReactElement {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const app = useContext(ClientApplicationContext);
  const login = usePasswordLogin();
  // The sign-up link follows the server: it is hidden while `auth.emailAndPassword` turns sign-up off.
  const signUpAvailable = useSignUpAvailable();
  const resetCapability = usePasswordResetCapability();

  const [dtConfig, setDtConfig] = useState<DingtalkPublicConfig | null>(null);
  const [jsapiStatus, setJsapiStatus] = useState<'idle' | 'signing' | 'error'>(
    'idle',
  );
  const [jsapiError, setJsapiError] = useState('');

  const dingtalkErrCode = params.get('dingtalkError') ?? '';
  const dingtalkErrKey = DINGTALK_ERROR_MAP[dingtalkErrCode];
  const returnTo = safeReturnTo(
    params.get('returnTo') ?? params.get('redirect'),
  );

  const basePath = (
    (app?.runtime as { basename?: string } | undefined)?.basename ?? ''
  ).replace(/\/+$/u, '');
  const oauthHref = returnTo
    ? `${basePath}/api/dingtalk/oauth/authorize?returnTo=${encodeURIComponent(returnTo)}`
    : `${basePath}/api/dingtalk/oauth/authorize`;

  useEffect(() => {
    if (!app?.services?.has?.(apiClientToken)) return;
    let active = true;
    const api = app.services.resolve(apiClientToken);
    void api
      .request<{ data?: DingtalkPublicConfig }>({
        path: 'dingtalk/public-config',
      })
      .then(async (res) => {
        if (!active || !res?.data) return;
        const cfg = res.data;
        setDtConfig(cfg);
        const isDingTalkEnv =
          typeof navigator !== 'undefined' &&
          /DingTalk/iu.test(navigator.userAgent);
        if (isDingTalkEnv && cfg.jsapiReady && cfg.corpId) {
          setJsapiStatus('signing');
          try {
            const dd = await import('dingtalk-jsapi');
            const authRes = await dd.runtime.permission.requestAuthCode({
              corpId: cfg.corpId,
            });
            if (!active) return;
            await api.request({
              path: 'dingtalk/jsapi-login',
              method: 'POST',
              json: { authCode: authRes.code },
            });
            const destination = returnTo
              ? `${basePath}${returnTo}`
              : `${basePath}/`;
            window.location.assign(destination);
          } catch (err) {
            if (!active) return;
            setJsapiStatus('error');
            setJsapiError(err instanceof Error ? err.message : String(err));
          }
        }
      })
      .catch(() => {
        // Ignore when endpoint unavailable in minimal test harnesses
      });
    return () => {
      active = false;
    };
  }, [app, basePath, returnTo]);

  return (
    <AuthPage
      className='auth-login-page'
      description={t('auth.loginDescription')}
      title={t('auth.welcome')}
    >
      {jsapiStatus === 'signing' ? (
        <Alert className='mb-4'>
          <AlertDescription>
            {t('enterprise.dingtalk.jsapiAutoLogin')}
          </AlertDescription>
        </Alert>
      ) : null}
      {dingtalkErrKey || jsapiError ? (
        <Alert variant='destructive' className='mb-4'>
          <AlertDescription>
            {jsapiError || (dingtalkErrKey ? t(dingtalkErrKey as never) : '')}
          </AlertDescription>
        </Alert>
      ) : null}
      <AuthMethods
        labels={{
          continueWith: t('auth.continueWith'),
          methods: t('auth.methods'),
          separator: t('auth.or'),
        }}
        methods={[
          {
            content: (
              <div className='space-y-4'>
                <PasswordLoginForm
                  error={login.error?.message}
                  footer={
                    signUpAvailable ? (
                      <>
                        {t('auth.noAccount')}{' '}
                        <Link to='/register'>{t('auth.signUp')}</Link>
                      </>
                    ) : undefined
                  }
                  forgotPasswordLink={
                    resetCapability.data?.passwordResetAvailable === true ? (
                      <Link to='/forgot-password'>{t('auth.forgotLink')}</Link>
                    ) : undefined
                  }
                  labels={{
                    hidePassword: t('auth.hidePassword'),
                    identifier: t('auth.identifier'),
                    password: t('auth.password'),
                    showPassword: t('auth.showPassword'),
                    submit: t('auth.signIn'),
                    submitting: t('auth.signingIn'),
                  }}
                  onSubmit={login.submit}
                  submitting={login.isPending}
                />
                {dtConfig?.oauthReady ? (
                  <div className='border-t pt-4'>
                    <Button
                      variant='outline'
                      className='w-full'
                      nativeButton={false}
                      render={<a href={oauthHref} />}
                    >
                      <MessageSquare className='size-4 text-primary' />
                      {t('enterprise.dingtalk.loginButton')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ),
            id: 'password',
            label: t('auth.password'),
          },
        ]}
      />
    </AuthPage>
  );
}
