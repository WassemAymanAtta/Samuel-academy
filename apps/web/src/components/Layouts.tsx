import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgePercent,
  Bell,
  BookOpen,
  CheckCheck,
  ClipboardList,
  CreditCard,
  GraduationCap,
  Home,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  Package,
  Settings2,
  TrendingUp,
  User,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { Logo } from './Logo';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from '../context/ThemeContext';
import { LanguageToggle } from '../context/LanguageContext';
import { Button } from './ui';
import { api } from '../lib/api';

const studentNav = [
  { to: '/app', label: 'الرئيسية', short: 'الرئيسية', icon: Home, end: true },
  { to: '/app/catalog', label: 'المواد والكورسات', short: 'الكورسات', icon: Library },
  { to: '/app/purchases', label: 'مشترياتي والدفع', short: 'الدفع', icon: Wallet },
  { to: '/app/results', label: 'درجاتي', short: 'درجاتي', icon: ClipboardList },
  { to: '/app/profile', label: 'الملف الشخصي', short: 'ملفي', icon: User },
];

const adminNav = [
  { to: '/admin', label: 'نظرة عامة', short: 'الرئيسية', icon: LayoutDashboard, end: true },
  { to: '/admin/students', label: 'الطلاب', short: 'الطلاب', icon: Users },
  { to: '/admin/students/pending', label: 'طلبات التسجيل', short: 'التسجيل', icon: UserCheck },
  { to: '/admin/content', label: 'المواد والمحتوى', short: 'المحتوى', icon: BookOpen },
  { to: '/admin/exams', label: 'الأسئلة والاختبارات', short: 'الاختبارات', icon: ClipboardList },
  { to: '/admin/products', label: 'الباقات والأسعار', short: 'الباقات', icon: Package },
  { to: '/admin/discounts', label: 'الخصومات والأكواد', short: 'الخصومات', icon: BadgePercent },
  { to: '/admin/payments', label: 'طلبات الدفع', short: 'الدفع', icon: CreditCard },
  { to: '/admin/progress', label: 'تقدم الطلاب', short: 'التقدم', icon: TrendingUp },
  { to: '/admin/profile', label: 'الملف الشخصي', short: 'ملفي', icon: User },
];

function NavItems({ items, onNavigate }: { items: typeof studentNav; onNavigate?: () => void }) {
  return (
    <nav className="space-y-1.5">
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
              isActive ? 'bg-teal-light text-teal-dark' : 'text-slate-500 hover:bg-slate-50 hover:text-navy'
            }`
          }
        >
          <Icon className="h-[18px] w-[18px]" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

interface NotificationItem {
  id: string;
  type: 'EXAM' | 'LESSON' | 'COURSE' | 'SYSTEM';
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

const notificationTones: Record<NotificationItem['type'], string> = {
  EXAM: 'bg-gold/20 text-amber-800',
  LESSON: 'bg-teal-light text-teal-dark',
  COURSE: 'bg-navy/10 text-navy',
  SYSTEM: 'bg-slate-100 text-slate-600',
};

function timeAgo(value: string) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `منذ ${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `منذ ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'منذ يوم' : `منذ ${days} أيام`;
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  async function load() {
    try {
      const data = await api.get<{ items: NotificationItem[]; unread: number }>('/api/notifications');
      setItems(data.items ?? []);
      setUnread(data.unread ?? 0);
    } catch {
      // A notification hiccup must never break the layout.
    }
  }

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return;
    load();
    const onClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  async function markRead(id?: string) {
    try {
      const result = await api.post<{ ok: boolean; unread: number }>('/api/notifications/read', id ? { id } : {});
      setUnread(result.unread);
      setItems((prev) => prev.map((item) => (id && item.id !== id ? item : { ...item, readAt: item.readAt ?? new Date().toISOString() })));
    } catch {
      // Ignore; the next poll corrects the state.
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-navy transition hover:bg-slate-100"
        aria-label="الإشعارات"
        aria-expanded={open}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -left-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-extrabold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-11 z-50 w-[min(88vw,21rem)] overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-lift animate-soft-pop">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-extrabold text-navy">الإشعارات</p>
            {unread > 0 && (
              <button type="button" onClick={() => markRead()} className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-dark hover:underline">
                <CheckCheck className="h-3.5 w-3.5" /> تعليم الكل كمقروء
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs font-bold text-muted">لا توجد إشعارات بعد. ستظهر هنا عند إضافة درس أو اختبار أو كورس جديد.</p>
            ) : (
              items.map((item) => {
                const content = (
                  <div className={`flex gap-3 px-4 py-3 transition hover:bg-slate-50 ${item.readAt ? 'opacity-70' : ''}`}>
                    <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${item.readAt ? 'bg-slate-200' : 'bg-teal'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-extrabold text-navy">{item.title}</p>
                        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-extrabold ${notificationTones[item.type]}`}>
                          {item.type === 'EXAM' ? 'اختبار' : item.type === 'LESSON' ? 'درس' : item.type === 'COURSE' ? 'كورس' : 'نظام'}
                        </span>
                      </div>
                      {item.body && <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted">{item.body}</p>}
                      <p className="mt-1 text-[10px] font-bold text-slate-400">{timeAgo(item.createdAt)}</p>
                    </div>
                  </div>
                );
                return item.link ? (
                  <Link key={item.id} to={item.link} onClick={() => { markRead(item.id); setOpen(false); }} className="block border-b border-slate-50 last:border-0">
                    {content}
                  </Link>
                ) : (
                  <button key={item.id} type="button" onClick={() => markRead(item.id)} className="block w-full border-b border-slate-50 text-right last:border-0">
                    {content}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DashboardShell({ items, panelTitle }: { items: typeof studentNav; panelTitle: string }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  // Close the drawer whenever the route changes, and support Escape / backdrop dismissal.
  useEffect(() => setOpen(false), [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  async function handleLogout() {
    await logout();
    navigate('/');
  }

  // A long admin menu would be unreadable in the bottom bar on small phones.
  const bottomItems = items.length > 5 ? items.slice(0, 3) : items;
  const hasMore = items.length > bottomItems.length;
  const moreActive = hasMore && !bottomItems.some((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`));

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-100 bg-white px-4 backdrop-blur dark:bg-surface md:px-7">
        <div className="flex min-w-0 items-center gap-2">
          <button
            className="shrink-0 rounded-lg p-2 text-navy hover:bg-slate-100 lg:hidden"
            onClick={() => setOpen((value) => !value)}
            aria-label="القائمة"
            aria-expanded={open}
            aria-controls="dashboard-nav"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <Logo to={items[0].to} compact />
          <span className="mr-1 hidden rounded-lg bg-navy/5 px-2.5 py-1 text-[11px] font-extrabold text-navy sm:inline">{panelTitle}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <NotificationBell />
          <LanguageToggle />
          <ThemeToggle />
          <div className="hidden text-left sm:block">
            <p className="text-xs font-bold text-navy">{user?.name}</p>
            <p className="code-ltr text-[10px] text-muted">{user?.email}</p>
          </div>
          <Link
            to={user?.role === 'ADMIN' ? '/admin/profile' : '/app/profile'}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-navy text-sm font-extrabold text-white transition hover:bg-navy-light"
            title="الملف الشخصي"
            aria-label="الملف الشخصي"
          >
            {user?.name.charAt(0)}
          </Link>
          <Button variant="ghost" size="sm" onClick={handleLogout} title="تسجيل الخروج">
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">خروج</span>
          </Button>
        </div>
      </header>

      {open && (
        <button
          type="button"
          aria-label="إغلاق القائمة"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-navy/50 backdrop-blur-sm lg:hidden"
        />
      )}

      <div className="mx-auto flex w-full max-w-[1500px]">
        <aside
          id="dashboard-nav"
          className={`fixed inset-y-0 right-0 z-50 flex w-[min(88vw,20rem)] flex-col overflow-y-auto border-l border-slate-100 bg-white px-4 pb-7 pt-5 shadow-2xl transition-transform duration-300 ease-out lg:sticky lg:bottom-auto lg:top-16 lg:z-auto lg:block lg:h-[calc(100vh-4rem)] lg:w-64 lg:translate-x-0 lg:px-4 lg:py-7 lg:shadow-none ${
            open ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div className="mb-3 flex items-center justify-between px-2 lg:hidden">
            <span className="text-sm font-extrabold text-navy">القائمة الرئيسية</span>
            <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق القائمة" className="rounded-lg p-2 text-navy hover:bg-slate-100">
              <X className="h-5 w-5" />
            </button>
          </div>
          <p className="mb-4 hidden px-4 text-[11px] font-extrabold uppercase tracking-wider text-muted lg:block">القائمة الرئيسية</p>
          <NavItems items={items} onNavigate={() => setOpen(false)} />
          <div className="mt-8 rounded-2xl bg-navy p-4 text-white">
            <GraduationCap className="mb-2 h-6 w-6 text-gold" />
            <p className="text-xs font-bold">تعلّم بلا حدود</p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-300">أكمل درساً واحداً اليوم واقترب من هدفك.</p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-4 pb-24 md:p-7 md:pb-24 lg:p-9 lg:pb-9">
          <Outlet />
        </main>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-30 flex justify-around border-t border-slate-100 bg-white px-2 py-2 backdrop-blur dark:bg-surface lg:hidden">
        {bottomItems.map(({ to, short, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-bold ${isActive ? 'text-teal-dark' : 'text-muted'}`}
          >
            <Icon className="h-5 w-5" />
            {short}
          </NavLink>
        ))}
        {hasMore && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={`flex flex-1 flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-bold ${moreActive ? 'text-teal-dark' : 'text-muted'}`}
          >
            <Menu className="h-5 w-5" />
            المزيد
          </button>
        )}
      </nav>
    </div>
  );
}

export function StudentLayout() {
  return <DashboardShell items={studentNav} panelTitle="مساحة الطالب" />;
}

export function AdminLayout() {
  return <DashboardShell items={adminNav} panelTitle="لوحة الإدارة" />;
}

export function PublicLayout() {
  return (
    <div className="min-h-screen">
      <Outlet />
      <footer className="border-t border-line bg-surface py-8 text-center text-xs text-muted">
        <div className="mb-3 flex justify-center"><Logo /></div>
        <div className="mb-4 flex justify-center gap-2"><LanguageToggle /><ThemeToggle /></div>
        <p>© 2026 صموئيل أكاديمي — منصة تعليمية تجريبية (MVP)</p>
        <p className="mt-1">بيانات الدفع المعروضة تجريبية وغير حقيقية.</p>
      </footer>
    </div>
  );
}

export function DemoBadge() {
  return <span className="rounded-md bg-gold/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">DEMO</span>;
}

export function AdminOnlyLink() {
  return (
    <Link to="/admin" className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-dark">
      <Settings2 className="h-3.5 w-3.5" /> لوحة الإدارة
    </Link>
  );
}
