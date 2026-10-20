import { useState } from 'react';
import { defaultAvatar } from '../../lib/defaultAvatar';
import { safeImageUrl } from '../../lib/safeHtml';

export default function UserAvatar({ user, fallbackKey, alt = '', className, style }) {
  const [failedSource, setFailedSource] = useState(null);
  const custom = safeImageUrl(user?.avatar_url || user?.avatarUrl || user?.profile_picture_url);
  const source = custom && custom !== failedSource ? custom : defaultAvatar(user, fallbackKey);
  return <img src={source} alt={alt} className={className} width="128" height="128"
    loading="lazy" decoding="async" onError={custom && source === custom ? () => setFailedSource(custom) : undefined}
    style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit', ...style }} />;
}
