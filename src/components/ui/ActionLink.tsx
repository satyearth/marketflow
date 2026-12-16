import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from '@phosphor-icons/react';

interface ActionLinkProps {
  to: string;
  children: ReactNode;
  compact?: boolean;
}

export function ActionLink({ to, children, compact = false }: ActionLinkProps) {
  return (
    <Link to={to} className={`wb-action-link${compact ? ' wb-action-link--compact' : ''}`}>
      <span>{children}</span>
      <ArrowRight size={compact ? 12 : 14} weight="bold" aria-hidden="true" />
    </Link>
  );
}
