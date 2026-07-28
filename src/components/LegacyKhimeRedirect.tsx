import { Navigate, useLocation } from 'react-router-dom';
import { fromLegacyKhimePath } from '../lib/khimeRoutes';

/** Permanent redirect from /khime/* to /* for old links. */
export function LegacyKhimeRedirect() {
  const location = useLocation();
  const next = fromLegacyKhimePath(location.pathname);
  return <Navigate to={`${next}${location.search}${location.hash}`} replace />;
}
