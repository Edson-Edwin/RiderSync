import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Bike, ShieldCheck, Ticket, UserRound } from 'lucide-react';
import { UserMenu } from '../arc/user-menu/user-menu';
import { defaultAvatar } from '../../lib/defaultAvatar';
import { safeImageUrl } from '../../lib/safeHtml';
import '../arc/foundation.css';

export default function AccountMenu({ user, open, onOpenChange, onSignOut }) {
  const navigate = useNavigate();
  const [failedSource, setFailedSource] = useState(null);
  const custom = safeImageUrl(user.avatar_url || user.avatarUrl);
  const avatarSrc = custom && custom !== failedSource ? custom : defaultAvatar(user);
  const role = user.role === 'ROLE_ADMIN' ? 'Admin' : user.role === 'ROLE_AGENCY' ? 'Agency' : 'Rider';
  return <span className="arc-date-theme account-menu-shell" onErrorCapture={event => {
    if (custom && event.target instanceof HTMLImageElement && event.target.src === custom) setFailedSource(custom);
  }}>
    <UserMenu user={{ name: user.full_name || user.fullName || user.email || 'Rider', email: user.email || '', plan: role, avatarSrc }}
      showName showTheme={false} open={open} onOpenChange={onOpenChange} onSignOut={onSignOut}
      items={[
        { label: 'Profile', icon: <UserRound size={16} />, onSelect: () => navigate('/profile') },
        { label: 'Notifications', icon: <Bell size={16} />, onSelect: () => navigate('/notifications') },
        { label: 'Account security', icon: <ShieldCheck size={16} />, onSelect: () => navigate('/profile#account-security') },
        { label: 'Shared locations', icon: <ShieldCheck size={16} />, onSelect: () => navigate('/shared-locations') },
        { label: 'SOS · Request help', icon: <ShieldCheck size={16} />, onSelect: () => navigate('/sos') },
        { label: 'My Garage', icon: <Bike size={16} />, onSelect: () => navigate('/garage') },
        { label: 'My Tickets', icon: <Ticket size={16} />, onSelect: () => navigate('/my-tickets') },
      ]} />
  </span>;
}
