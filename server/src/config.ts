import 'dotenv/config';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  mock: env.MOCK_DEVICES === '1',
  pco: {
    appId: env.PCO_APP_ID ?? '',
    secret: env.PCO_SECRET ?? '',
    serviceTypeId: env.PCO_SERVICE_TYPE_ID ?? '',
  },
  propresenter: {
    host: env.PROPRESENTER_HOST ?? '',
    port: Number(env.PROPRESENTER_PORT ?? 50001),
  },
  mixer: {
    host: env.MIXER_HOST ?? '',
    port: Number(env.MIXER_PORT ?? 10023),
  },
  shure: {
    receivers: (env.SHURE_RECEIVERS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  },
};
