import { useEffect, useRef } from 'react';
import { observeMobileRecords } from './mobile-records.js';
import type { ComponentProps, ReactElement } from 'react';

import { cn } from 'cn';
import './dashboard-banner.css';
import './business-display.css';

export type PageContainerProps = ComponentProps<'section'>;

/**
 * The frame of a page: the full width, the responsive padding, and the spacing between its sections.
 *
 * A page renders one. Content that renders inside another page — an inline child route, a tab panel — already sits in
 * that page's container and adds none of its own, while a covering `RouteChildPage` is a surface of its own and
 * places one inside it.
 */
export function PageContainer({
  className,
  ...props
}: PageContainerProps): ReactElement {
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (sectionRef.current && typeof window.matchMedia === 'function')
      return observeMobileRecords(sectionRef.current);
  }, []);
  return (
    <section
      data-erp-page=''
      ref={sectionRef}
      className={cn('min-w-0 w-full space-y-6 p-4 sm:p-6 md:p-8', className)}
      {...props}
    />
  );
}
