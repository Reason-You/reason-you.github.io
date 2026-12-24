'use client';

import { Suspense, type MouseEvent, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import { markCampfireArrival } from '@/lib/sky/entry-intent';

function handleMarshmallowInviteClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
    }
    markCampfireArrival();
}

interface AboutProps {
    content: string;
    title?: string;
}

const marshmallowLinkClassName = 'marshmallow-link group focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2';

function CampfireInviteMark() {
    return (
        <span className="marshmallow-link-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" focusable="false">
                <path
                    d="M12 3.5C10.9 6.3 8.2 7.8 8.2 11.2C8.2 13.5 9.9 15.2 12 15.2C14.1 15.2 15.8 13.5 15.8 11.2C15.8 9.2 14.6 7.8 13.6 6.7C13.3 8.1 12.6 8.8 12.1 9.1C12.5 7.2 12.4 5.2 12 3.5Z"
                    fill="currentColor"
                    fillOpacity="0.18"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                />
                <path
                    d="M5.5 19.2L18.5 16.3M5.5 16.3L18.5 19.2"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    strokeLinecap="round"
                />
            </svg>
        </span>
    );
}

function MarshmallowLinkContent({ children }: { children: ReactNode }) {
    return (
        <>
            <CampfireInviteMark />
            <span className="marshmallow-link-title">
                {children}
                <span aria-hidden="true" className="marshmallow-link-arrow">→</span>
            </span>
        </>
    );
}

function MarshmallowLink({ children }: { children: ReactNode }) {
    const searchParams = useSearchParams();
    const params = new URLSearchParams(searchParams.toString());
    params.delete('facing');
    const query = params.toString();
    return (
        <Link
            href={`/stars-above${query ? `?${query}` : ''}`}
            className={marshmallowLinkClassName}
            onClick={handleMarshmallowInviteClick}
        >
            <MarshmallowLinkContent>{children}</MarshmallowLinkContent>
        </Link>
    );
}

export default function About({ content, title = 'About' }: AboutProps) {
    return (
        <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
        >
            <h2 className="text-2xl font-serif font-bold text-primary mb-4">{title}</h2>
            <div className="text-neutral-700 dark:text-neutral-600 leading-relaxed">
                <ReactMarkdown
                    components={{
                        h1: ({ children }) => <h1 className="text-3xl font-serif font-bold text-primary mt-8 mb-4">{children}</h1>,
                        h2: ({ children }) => <h2 className="text-2xl font-serif font-bold text-primary mt-8 mb-4 border-b border-neutral-200 dark:border-neutral-800 pb-2">{children}</h2>,
                        h3: ({ children }) => <h3 className="text-xl font-semibold text-primary mt-6 mb-3">{children}</h3>,
                        p: ({ children }) => <p className="mb-4 last:mb-0">{children}</p>,
                        ul: ({ children }) => <ul className="list-disc list-inside mb-4 space-y-1 ml-4">{children}</ul>,
                        ol: ({ children }) => <ol className="list-decimal list-inside mb-4 space-y-1 ml-4">{children}</ol>,
                        li: ({ children }) => <li className="mb-1">{children}</li>,
                        a: ({ ...props }) => props.href === '/stars-above' ? (
                            <Suspense fallback={
                                <Link href="/stars-above" className={marshmallowLinkClassName} onClick={handleMarshmallowInviteClick}>
                                    <MarshmallowLinkContent>{props.children}</MarshmallowLinkContent>
                                </Link>
                            }>
                                <MarshmallowLink>{props.children}</MarshmallowLink>
                            </Suspense>
                        ) : (
                            <a
                                {...props}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-accent font-medium transition-all duration-200 rounded hover:bg-accent/10 hover:shadow-sm"
                            />
                        ),
                        blockquote: ({ children }) => (
                            <blockquote className="border-l-4 border-accent/50 pl-4 italic my-4 text-neutral-600 dark:text-neutral-500">
                                {children}
                            </blockquote>
                        ),
                        strong: ({ children }) => <strong className="font-semibold text-primary">{children}</strong>,
                        em: ({ children }) => <em className="italic text-neutral-600 dark:text-neutral-500">{children}</em>,
                    }}
                >
                    {content}
                </ReactMarkdown>
            </div>
        </motion.section>
    );
}
