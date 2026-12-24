'use client';

import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Disclosure } from '@headlessui/react';
import { Bars3Icon, XMarkIcon } from '@heroicons/react/24/outline';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { SiteConfig } from '@/lib/config';

interface NavigationProps {
  items: SiteConfig['navigation'];
  siteTitle: string;
  enableOnePageMode?: boolean;
}

function StarSparkIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('shrink-0', className)}
    >
      <path
        d="M8 1.4L9.35 6.65L14.6 8L9.35 9.35L8 14.6L6.65 9.35L1.4 8L6.65 6.65L8 1.4Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function NavigationQuery({ onChange }: { onChange: (search: string) => void }) {
  const query = useSearchParams().toString();
  useEffect(() => {
    onChange(query ? `?${query}` : '');
  }, [query, onChange]);
  return null;
}

export default function Navigation({ items, siteTitle, enableOnePageMode }: NavigationProps) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [activeHash, setActiveHash] = useState('');
  const [hoveredHref, setHoveredHref] = useState<string | null>(null);
  // Keep the current query string (e.g. ?lat=&lon= sky test params, or ?sky=)
  // when navigating between pages, so a shared/test link does not "run away".
  const [search, setSearch] = useState('');

  const withQuery = (href: string): string => {
    if (!search) return href;
    const [path, hash] = href.split('#');
    const separator = path.includes('?') ? '&' : '?';
    return `${path}${separator}${search.slice(1)}${hash ? `#${hash}` : ''}`;
  };

  useEffect(() => {
    const handleScroll = () => {
      const isScrolled = window.scrollY > 20;
      setScrolled(isScrolled);
    };

    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (enableOnePageMode) {
      // Set initial hash on client-side to avoid hydration mismatch
      setActiveHash(window.location.hash);
      const handleHashChange = () => setActiveHash(window.location.hash);
      window.addEventListener('hashchange', handleHashChange);

      // Scroll Spy Logic
      const observerCallback = (entries: IntersectionObserverEntry[]) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            // Update active hash based on intersecting section
            const id = entry.target.id;
            // Only update if we are not currently scrolling to a target (optional refinement, 
            // but for now simple intersection is enough, we might want to debounce or check intersection ratio)
            // We use history.replaceState to update URL without jumping or window.location.hash which might jump
            // But for the nav highlighting, we just need to update local state if we want it to be responsive
            // However, the requirement says "nav bar did not change". 
            // Let's update the activeHash state.
            setActiveHash(id === 'about' ? '' : `#${id}`);
          }
        });
      };

      const observerOptions = {
        root: null,
        rootMargin: '-20% 0px -60% 0px', // Adjust these margins to trigger when section is roughly in view
        threshold: 0
      };

      const observer = new IntersectionObserver(observerCallback, observerOptions);

      // Observe all sections
      items.forEach(item => {
        if (item.type === 'page') {
          const element = document.getElementById(item.target);
          if (element) observer.observe(element);
        }
      });

      return () => {
        window.removeEventListener('hashchange', handleHashChange);
        observer.disconnect();
      };
    }
  }, [enableOnePageMode, items]);

  const isDesktopItemActive = (item: SiteConfig['navigation'][number]) =>
    enableOnePageMode && item.type !== 'link'
      ? activeHash === `#${item.target}` || (!activeHash && item.target === 'about')
      : (item.href === '/'
        ? pathname === '/'
        : pathname.startsWith(item.href));

  const getDesktopItemHref = (item: SiteConfig['navigation'][number]) =>
    withQuery(enableOnePageMode && item.type !== 'link' ? `/#${item.target}` : item.href);

  const activeItem = items.find((item) => isDesktopItemActive(item)) ?? null;
  const activeHref = activeItem ? getDesktopItemHref(activeItem) : null;
  const indicatorHref = hoveredHref ?? activeHref;

  return (
    <Disclosure as="nav" className="fixed top-0 left-0 right-0 z-50">
      {({ open, close }) => (
        <>
          <Suspense fallback={null}>
            <NavigationQuery onChange={setSearch} />
          </Suspense>
          <motion.div
            initial={{ y: -100 }}
            animate={{ y: 0 }}
            transition={{ duration: 0.6 }}
            className={cn(
              'transition-all duration-300 ease-out',
              scrolled
                ? 'bg-background/80 backdrop-blur-xl border-b border-neutral-200/50 shadow-lg'
                : 'bg-transparent'
            )}
          >
            <div className="max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8">
              <div className="flex justify-between items-center h-16 lg:h-20">
                {/* Logo/Name */}
                <motion.div
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                  className="flex-shrink-0"
                >
                  <Link
                    href={withQuery('/')}
                    onClick={() => { if (open) close(); }}
                    className="inline-flex items-center"
                  >
                    <Image
                      src="/brand-logo.png"
                      alt={`${siteTitle} logo`}
                      width={320}
                      height={96}
                      className="h-9 max-[374px]:h-8 sm:h-12 w-auto lg:h-14"
                      priority
                    />
                  </Link>
                </motion.div>

                {/* Desktop Navigation */}
                <div className="hidden lg:block">
                  <div className="ml-10 flex items-center space-x-8">
                    <div
                      className="flex items-baseline space-x-1"
                      onMouseLeave={() => setHoveredHref(null)}
                    >
                      {items.map((item) => {
                        const isActive = isDesktopItemActive(item);
                        const href = getDesktopItemHref(item);
                        const showIndicator = indicatorHref === href;

                        return (
                          <Link
                            key={item.title}
                            href={href}
                            prefetch={true}
                            onClick={() => enableOnePageMode && item.type !== 'link' && setActiveHash(`#${item.target}`)}
                            onMouseEnter={() => setHoveredHref(href)}
                            className={cn(
                              'relative px-3 py-2 text-sm font-medium rounded-lg transition-colors duration-150',
                              isActive
                                ? 'text-primary'
                                : hoveredHref === href
                                  ? 'text-primary'
                                  : 'text-neutral-600'
                            )}
                          >
                            <span className="relative z-10 inline-flex items-center gap-1.5">
                              {item.href === '/stars-above' && <StarSparkIcon className="text-accent" />}
                              {item.title}
                            </span>
                            {showIndicator && (
                              <motion.div
                                layoutId="navIndicator"
                                className={cn(
                                  'absolute inset-0 rounded-lg',
                                  isActive && hoveredHref === null
                                    ? 'bg-accent/10'
                                    : isActive
                                      ? 'bg-accent/10'
                                      : 'bg-accent/[0.07]'
                                )}
                                initial={false}
                                transition={{
                                  type: 'spring',
                                  stiffness: 400,
                                  damping: 28
                                }}
                              />
                            )}
                          </Link>
                        );
                      })}
                    </div>
                    <ThemeToggle />
                  </div>
                </div>

                {/* Mobile direct sky shortcut, theme toggle, and menu button */}
                <div className="lg:hidden flex items-center space-x-1.5 sm:space-x-2">
                  <Link
                    href={withQuery('/stars-above')}
                    prefetch={true}
                    onClick={() => { if (open) close(); }}
                    className={cn(
                      'inline-flex items-center gap-1.5 min-h-10 px-2 max-[374px]:px-1 rounded text-xs font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2',
                      pathname.startsWith('/stars-above')
                        ? 'text-accent'
                        : 'text-primary hover:text-accent'
                    )}
                  >
                    <StarSparkIcon className="text-accent" />
                    <span>Stars Above</span>
                  </Link>
                  <ThemeToggle />
                  <Disclosure.Button className="inline-flex items-center justify-center p-2 rounded-md text-neutral-600 hover:text-primary hover:bg-neutral-100 dark:hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-accent transition-colors duration-200">
                    <span className="sr-only">Open main menu</span>
                    <motion.div
                      animate={{ rotate: open ? 180 : 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      {open ? (
                        <XMarkIcon className="block h-6 w-6" aria-hidden="true" />
                      ) : (
                        <Bars3Icon className="block h-6 w-6" aria-hidden="true" />
                      )}
                    </motion.div>
                  </Disclosure.Button>
                </div>
              </div>
            </div>
          </motion.div>

          {/* Mobile Navigation Menu */}
          <AnimatePresence>
            {open && (
              <Disclosure.Panel static>
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.3 }}
                  className="lg:hidden bg-background/95 backdrop-blur-xl border-b border-neutral-200/50 shadow-lg"
                >
                  <div className="px-2 pt-2 pb-3 space-y-1 sm:px-3">
                    {items.map((item, index) => {
                      const isActive = enableOnePageMode && item.type !== 'link'
                        ? (item.href === '/' ? pathname === '/' && !activeHash : activeHash === `#${item.target}`)
                        : (item.href === '/'
                          ? pathname === '/'
                          : pathname.startsWith(item.href));

                      const href = withQuery(
                        enableOnePageMode && item.type !== 'link'
                          ? (item.href === '/' ? '/' : `/#${item.target}`)
                          : item.href
                      );

                      return (
                        <motion.div
                          key={item.title}
                          initial={{ opacity: 0, x: -20 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: index * 0.1 }}
                        >
                          <Disclosure.Button
                            as={Link}
                            href={href}
                            prefetch={true}
                            onClick={() => enableOnePageMode && item.type !== 'link' && setActiveHash(item.href === '/' ? '' : `#${item.target}`)}
                            className={cn(
                              'block px-3 py-2 rounded-md text-base font-medium transition-all duration-200',
                              isActive
                                ? 'text-primary bg-accent/10 border-l-4 border-accent'
                                : 'text-neutral-600 hover:text-primary hover:bg-neutral-50'
                            )}
                          >
                            <span className="inline-flex items-center gap-2">
                              {item.href === '/stars-above' && <StarSparkIcon className="text-accent" />}
                              {item.title}
                            </span>
                          </Disclosure.Button>
                        </motion.div>
                      );
                    })}
                  </div>
                </motion.div>
              </Disclosure.Panel>
            )}
          </AnimatePresence>
        </>
      )}
    </Disclosure>
  );
}
