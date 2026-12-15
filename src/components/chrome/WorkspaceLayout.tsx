import type { ReactNode } from 'react';
import { AppShell } from './AppShell';
import '@/features/shared/analytics.css';

export interface WorkspaceLayoutProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Authoritative root shell shared by all 9 MarketFlow routes.
 * Renders the persistent sidebar, 60px desktop topbar, stable-gutter scroller,
 * and shared page padding container.
 */
export function WorkspaceLayout({ title, description, actions, children }: WorkspaceLayoutProps) {
  return (
    <AppShell title={title} description={description} actions={actions}>
      {children}
    </AppShell>
  );
}

export interface PageContainerProps {
  variant?: 'analytical' | 'readable';
  className?: string;
  children: ReactNode;
}

/**
 * Shared page-content wrapper establishing identical left/right rails and 16px vertical
 * section spacing across analytical routes (`analytical`) and left-aligned forms/docs (`readable`).
 */
export function PageContainer({ variant = 'analytical', className = '', children }: PageContainerProps) {
  const variantCls = variant === 'readable' ? 'wb-page-container is-readable' : 'wb-page-container';
  return (
    <div className={[variantCls, className].filter(Boolean).join(' ')}>
      {children}
    </div>
  );
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

/** In-page section header aligned with shared card and toolbar rails. */
export function PageHeader({ title, description, actions, className = '' }: PageHeaderProps) {
  return (
    <div className={['an-card__head', className].filter(Boolean).join(' ')}>
      <div style={{ minWidth: 0 }}>
        <h2>{title}</h2>
        {description && <p className="an-note">{description}</p>}
      </div>
      {actions && <div className="mf-toolbar-meta">{actions}</div>}
    </div>
  );
}

export interface ToolbarProps {
  ariaLabel: string;
  right?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Unified 36px control toolbar with left-aligned filters and right-aligned utility actions. */
export function Toolbar({ ariaLabel, right, className = '', children }: ToolbarProps) {
  return (
    <section className={['an-toolbar', className].filter(Boolean).join(' ')} aria-label={ariaLabel}>
      <div className="mf-toolbar-group">{children}</div>
      {right && <div className="an-toolbar__right">{right}</div>}
    </section>
  );
}

export interface CardProps {
  title?: ReactNode;
  description?: ReactNode;
  headerRight?: ReactNode;
  ariaLabel?: string;
  className?: string;
  as?: 'section' | 'div' | 'article';
  children: ReactNode;
}

/** Standardized 16px-padded, 10px-radius surface card with top-aligned header. */
export function Card({
  title,
  description,
  headerRight,
  ariaLabel,
  className = '',
  as = 'section',
  children,
}: CardProps) {
  const Tag = as;
  return (
    <Tag className={['an-card', className].filter(Boolean).join(' ')} aria-label={ariaLabel}>
      {(title || description || headerRight) && (
        <div className="an-card__head">
          <div style={{ minWidth: 0 }}>
            {title && <h2>{title}</h2>}
            {description && <p className="an-note">{description}</p>}
          </div>
          {headerRight && <div className="mf-toolbar-meta">{headerRight}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}

export interface ChartCardProps {
  title: ReactNode;
  description?: ReactNode;
  headerRight?: ReactNode;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Chart container using `<figure>` with explicit zero outer margins so chart grids
 * align flush with toolbars and tables above and below.
 */
export function ChartCard({
  title,
  description,
  headerRight,
  ariaLabel,
  className = '',
  children,
}: ChartCardProps) {
  return (
    <figure className={['an-card', 'wb-chart-card', className].filter(Boolean).join(' ')} aria-label={ariaLabel}>
      <div className="an-card__head wb-chart-card__head">
        <div style={{ minWidth: 0 }}>
          <h3>{title}</h3>
          {description && <span className="an-note">{description}</span>}
        </div>
        {headerRight && <div className="mf-toolbar-meta">{headerRight}</div>}
      </div>
      {children}
    </figure>
  );
}

export interface TableContainerProps {
  ariaLabel: string;
  scrollable?: boolean;
  className?: string;
  children: ReactNode;
}

/** Standardized horizontal-safe data table container aligned to the page rail. */
export function TableContainer({ ariaLabel, scrollable = true, className = '', children }: TableContainerProps) {
  return (
    <section
      className={['an-table-wrap', scrollable ? 'is-scroll' : '', className].filter(Boolean).join(' ')}
      aria-label={ariaLabel}
    >
      {children}
    </section>
  );
}
