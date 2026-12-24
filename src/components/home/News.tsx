'use client';

import { Suspense, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import ReactMarkdown from 'react-markdown';

export interface NewsItem {
    date: string;
    content: string;
}

interface NewsProps {
    items: NewsItem[];
    title?: string;
}

const linkClassName = 'text-accent font-medium transition-all duration-200 rounded hover:bg-accent/10 hover:shadow-sm';

function InternalNewsLink({ href, children }: { href: string; children: ReactNode }) {
    const query = useSearchParams().toString();
    const [path, hash] = href.split('#');
    const separator = path.includes('?') ? '&' : '?';
    const target = query ? `${path}${separator}${query}${hash ? `#${hash}` : ''}` : href;
    return <Link href={target} className={linkClassName}>{children}</Link>;
}

export default function News({ items, title = 'News' }: NewsProps) {
    return (
        <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.4 }}
        >
            <h2 className="text-2xl font-serif font-bold text-primary mb-4">{title}</h2>
            <div className="space-y-3">
                {items.map((item, index) => (
                    <div key={index} className="flex items-start space-x-3">
                        <span className="text-xs text-neutral-500 mt-1 w-16 flex-shrink-0">{item.date}</span>
                        <div className="text-sm text-neutral-700">
                            <ReactMarkdown
                                components={{
                                    p: ({ children }) => <p>{children}</p>,
                                    a: ({ href, children, ...props }) => href?.startsWith('/') ? (
                                        <Suspense fallback={<Link href={href} className={linkClassName}>{children}</Link>}>
                                            <InternalNewsLink href={href}>{children}</InternalNewsLink>
                                        </Suspense>
                                    ) : (
                                        <a
                                            href={href}
                                            {...props}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={linkClassName}
                                        >
                                            {children}
                                        </a>
                                    ),
                                }}
                            >
                                {item.content}
                            </ReactMarkdown>
                        </div>
                    </div>
                ))}
            </div>
        </motion.section>
    );
}
