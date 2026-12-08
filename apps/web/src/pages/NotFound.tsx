import { Link } from 'react-router-dom';
import { Button } from '../components/ui';
import { useI18n } from '../i18n';

export default function NotFound() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-5 text-center">
      <p className="text-7xl font-extrabold text-navy/10">404</p>
      <h1 className="mt-2 text-2xl font-extrabold text-navy">{t('error.notFound')}</h1>
      <p className="mt-2 text-sm text-muted">{t('error.notFoundMsg')}</p>
      <Link to="/" className="mt-6"><Button>{t('error.goHome')}</Button></Link>
    </div>
  );
}
