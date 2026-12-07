import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { sendEmail, delay } from '@/lib/emailService';
import { buildMinimalistEmailHtml, interpolateVariables, extractNameFromEmail } from '@/lib/minimalistEmailTemplate';
import { logActivity } from '@/utils/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ALLOWED_ROLES = ['admin', 'Leader', 'faculty', 'captain', 'core'];

async function verifyAdminAuth() {
    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();

    if (!user || userError) {
        return { authorized: false, status: 401, error: 'Unauthorized: Session missing' };
    }

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, email, full_name, role')
        .eq('id', user.id)
        .single();

    if (profileError || !profile || !ALLOWED_ROLES.includes(profile.role)) {
        return { authorized: false, status: 403, error: 'Forbidden: Insufficient privileges' };
    }

    return { authorized: true, user, profile, supabase };
}

export async function GET(req) {
    try {
        const auth = await verifyAdminAuth();
        if (!auth.authorized) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const { supabase } = auth;
        const { searchParams } = new URL(req.url);
        const action = searchParams.get('action');

        if (action === 'event-attendees') {
            const eventId = searchParams.get('eventId');
            if (!eventId) {
                return NextResponse.json({ error: 'eventId required' }, { status: 400 });
            }

            const { data: registrations, error } = await supabase
                .from('event_registrations')
                .select('full_name, email, certificate_issued, created_at')
                .eq('event_id', eventId);

            if (error) throw error;

            const recipients = (registrations || [])
                .filter(r => r.email && r.email.includes('@'))
                .map(r => ({
                    name: r.full_name || 'Participant',
                    first_name: (r.full_name || 'Participant').split(' ')[0],
                    email: r.email,
                    certificate_status: r.certificate_issued ? 'Issued' : 'Pending'
                }));

            return NextResponse.json({
                recipients,
                count: recipients.length
            });
        }

        // Default: Get audience sources summary
        const [membersRes, eventsRes] = await Promise.all([
            supabase.from('profiles').select('id, full_name, email, role').order('created_at', { ascending: false }),
            supabase.from('events').select('id, title, date, location, status').order('created_at', { ascending: false }).limit(25)
        ]);

        const members = (membersRes.data || [])
            .filter(m => m.email && m.email.includes('@'))
            .map(m => ({
                name: m.full_name || 'Member',
                first_name: (m.full_name || 'Member').split(' ')[0],
                email: m.email,
                role: m.role || 'Member'
            }));

        return NextResponse.json({
            membersCount: members.length,
            membersSample: members.slice(0, 5),
            members,
            events: eventsRes.data || []
        });

    } catch (err) {
        console.error('[Admin Campaigns GET Error]:', err);
        return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const auth = await verifyAdminAuth();
        if (!auth.authorized) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const { supabase, profile } = auth;
        let body;
        try {
            body = await req.json();
        } catch (parseErr) {
            console.error('[Admin Campaigns POST] Body parse error:', parseErr);
            return NextResponse.json({ error: 'Request payload too large or invalid JSON format: ' + parseErr.message }, { status: 400 });
        }

        const {
            mode = 'broadcast', // 'test' | 'broadcast'
            testEmail,
            recipients = [],
            subject = 'Announcement',
            messageBody = '',
            header = {},
            footer = {},
            theme = {},
            button = {},
            attachments = [], // Array of { filename, content, contentType, isBase64, size }
            batches = [] // Array of { id, name, recipients, subject, messageBody, header, footer, theme, button, attachments }
        } = body;

        // Helper to sanitize attachments
        const sanitizeAttachments = (list) => (list || []).map(att => ({
            filename: att.filename,
            content: att.content,
            contentType: att.contentType || 'application/octet-stream',
            isBase64: att.isBase64 !== false,
            encoding: 'base64'
        }));

        // ══════════════════════════════════════════════════════
        // TEST MODE
        // ══════════════════════════════════════════════════════
        if (mode === 'test') {
            const targetTestEmail = testEmail || profile.email;
            if (!targetTestEmail) {
                return NextResponse.json({ error: 'Test recipient email is required' }, { status: 400 });
            }

            const mailAttachments = sanitizeAttachments(attachments);
            const derivedTestName = extractNameFromEmail(targetTestEmail);
            let sampleContext = (recipients && recipients[0]) ? { ...recipients[0] } : null;

            if (!sampleContext) {
                sampleContext = {
                    name: derivedTestName || profile.full_name || 'Sample Recipient',
                    first_name: (derivedTestName || profile.full_name || 'Sample').split(' ')[0],
                    email: targetTestEmail,
                    role: profile.role || 'Administrator',
                    organization: 'AWS Cloud Club DDU'
                };
            } else {
                sampleContext.email = targetTestEmail;
                const isGeneric = !sampleContext.name ||
                    sampleContext.name.toLowerCase() === targetTestEmail.toLowerCase() ||
                    /^(sample recipient|recipient|member|participant|\$\{\s*name\s*\}|\{\{\s*name\s*\}\})$/i.test(String(sampleContext.name).trim());

                if (isGeneric && derivedTestName) {
                    sampleContext.name = derivedTestName;
                    sampleContext.first_name = derivedTestName.split(' ')[0];
                }
            }

            const interpolatedSubject = `[TEST] ` + interpolateVariables(subject, sampleContext);
            const interpolatedBody = interpolateVariables(messageBody, sampleContext);
            const interpolatedBtnUrl = button?.url ? interpolateVariables(button.url, sampleContext) : '';
            const interpolatedHeaderTitle = header?.title ? interpolateVariables(header.title, sampleContext) : '';
            const interpolatedBadgeText = header?.badgeText ? interpolateVariables(header.badgeText, sampleContext) : '';
            const interpolatedFooterText = footer?.customText ? interpolateVariables(footer.customText, sampleContext) : '';

            const testHtml = buildMinimalistEmailHtml({
                title: interpolatedSubject,
                preheader: interpolatedSubject,
                rawBody: interpolatedBody,
                header: {
                    ...header,
                    title: interpolatedHeaderTitle || header?.title,
                    badgeText: interpolatedBadgeText || header?.badgeText
                },
                footer: {
                    ...footer,
                    customText: interpolatedFooterText || footer?.customText
                },
                theme,
                button: {
                    ...button,
                    url: interpolatedBtnUrl
                },
                attachments: mailAttachments
            });

            const sendRes = await sendEmail({
                to: targetTestEmail,
                subject: interpolatedSubject,
                html: testHtml,
                attachments: mailAttachments
            });

            if (!sendRes.success) {
                return NextResponse.json({ error: sendRes.error || 'Failed to dispatch test email' }, { status: 500 });
            }

            return NextResponse.json({
                success: true,
                testSent: true,
                to: targetTestEmail,
                message: `Test email successfully sent to ${targetTestEmail}`
            });
        }

        // ══════════════════════════════════════════════════════
        // BROADCAST MODE (Supports single or multi-group batches)
        // ══════════════════════════════════════════════════════
        let normalizedBatches = [];
        if (Array.isArray(batches) && batches.length > 0) {
            normalizedBatches = batches.filter(b => Array.isArray(b.recipients) && b.recipients.length > 0);
        } else if (Array.isArray(recipients) && recipients.length > 0) {
            normalizedBatches = [{
                name: 'Main Broadcast',
                recipients,
                subject: subject || 'Announcement',
                messageBody: messageBody || '',
                header,
                footer,
                theme,
                button,
                attachments
            }];
        }

        if (normalizedBatches.length === 0) {
            return NextResponse.json({ error: 'No recipients provided for broadcast' }, { status: 400 });
        }

        let totalTargeted = 0;
        let sentCount = 0;
        let failedCount = 0;
        const errors = [];
        const batchesResults = [];

        // Process each batch
        for (const batch of normalizedBatches) {
            const batchName = batch.name || 'Batch';
            const batchSubject = batch.subject || subject || 'Announcement';
            const batchBody = batch.messageBody || messageBody || '';
            const batchHeader = batch.header || header || {};
            const batchFooter = batch.footer || footer || {};
            const batchTheme = batch.theme || theme || {};
            const batchButton = batch.button || button || {};
            const batchDefaultAttachments = sanitizeAttachments(batch.attachments || attachments || []);

            // Clean & deduplicate recipients within this batch
            const uniqueRecipients = [];
            const seenInBatch = new Set();

            for (const r of batch.recipients) {
                const email = (r.email || r['Email'] || r['email address'] || '').trim().toLowerCase();
                if (email && email.includes('@') && !seenInBatch.has(email)) {
                    seenInBatch.add(email);
                    const derivedName = extractNameFromEmail(email);
                    const currentName = r.name ? String(r.name).trim() : '';
                    const isGeneric = !currentName ||
                        currentName.toLowerCase() === email.toLowerCase() ||
                        /^(sample recipient|recipient|member|participant|\$\{\s*name\s*\}|\{\{\s*name\s*\}\})$/i.test(currentName);

                    const finalName = !isGeneric ? currentName : (derivedName || currentName || 'Recipient');
                    uniqueRecipients.push({
                        ...r,
                        email,
                        name: finalName,
                        first_name: r.first_name || finalName.split(' ')[0]
                    });
                }
            }

            totalTargeted += uniqueRecipients.length;
            let batchSent = 0;
            let batchFailed = 0;

            const CHUNK_SIZE = 5;
            for (let i = 0; i < uniqueRecipients.length; i += CHUNK_SIZE) {
                const chunk = uniqueRecipients.slice(i, i + CHUNK_SIZE);
                const promises = chunk.map(async (recipient) => {
                    try {
                        // Check for individual recipient overrides
                        const targetSubject = recipient.customSubject ? recipient.customSubject.trim() : batchSubject;
                        const targetBody = recipient.customBody ? recipient.customBody.trim() : batchBody;
                        const targetAttachments = (recipient.customAttachments && Array.isArray(recipient.customAttachments) && recipient.customAttachments.length > 0)
                            ? sanitizeAttachments(recipient.customAttachments)
                            : batchDefaultAttachments;

                        const targetHeaderTitle = recipient.customHeaderTitle ? recipient.customHeaderTitle.trim() : (batchHeader?.title || 'AWS Cloud Community');
                        const targetBadgeText = recipient.customBadgeText ? recipient.customBadgeText.trim() : (batchHeader?.badgeText || 'AWS SBG DDU');
                        const targetFooterText = recipient.customFooterText ? recipient.customFooterText.trim() : (batchFooter?.customText || 'AWS Student Builder Group • Dharmsinh Desai University');

                        const personalizedSubject = interpolateVariables(targetSubject, recipient);
                        const personalizedBody = interpolateVariables(targetBody, recipient);
                        const personalizedBtnUrl = batchButton?.url ? interpolateVariables(batchButton.url, recipient) : '';
                        const personalizedHeaderTitle = interpolateVariables(targetHeaderTitle, recipient);
                        const personalizedBadgeText = interpolateVariables(targetBadgeText, recipient);
                        const personalizedFooterText = interpolateVariables(targetFooterText, recipient);

                        const html = buildMinimalistEmailHtml({
                            title: personalizedSubject,
                            preheader: personalizedSubject,
                            rawBody: personalizedBody,
                            header: {
                                ...batchHeader,
                                title: personalizedHeaderTitle || targetHeaderTitle,
                                badgeText: personalizedBadgeText || targetBadgeText
                            },
                            footer: {
                                ...batchFooter,
                                customText: personalizedFooterText || targetFooterText
                            },
                            theme: batchTheme,
                            button: {
                                ...batchButton,
                                url: personalizedBtnUrl
                            },
                            attachments: targetAttachments
                        });

                        const res = await sendEmail({
                            to: recipient.email,
                            subject: personalizedSubject,
                            html,
                            attachments: targetAttachments
                        });

                        if (res.success) {
                            sentCount++;
                            batchSent++;
                        } else {
                            failedCount++;
                            batchFailed++;
                            if (errors.length < 20) {
                                errors.push({ email: recipient.email, batch: batchName, error: res.error || 'Failed to deliver' });
                            }
                        }
                    } catch (err) {
                        failedCount++;
                        batchFailed++;
                        if (errors.length < 20) {
                            errors.push({ email: recipient.email, batch: batchName, error: err.message || 'Dispatch error' });
                        }
                    }
                });

                await Promise.allSettled(promises);

                if (i + CHUNK_SIZE < uniqueRecipients.length) {
                    await delay(120);
                }
            }

            batchesResults.push({
                name: batchName,
                targeted: uniqueRecipients.length,
                sent: batchSent,
                failed: batchFailed
            });
        }

        // Audit Log entry in Supabase (non-blocking)
        try {
            await logActivity(
                supabase,
                'EMAIL_CAMPAIGN_BROADCAST',
                `Admin ${profile.full_name || profile.email} broadcasted email campaign (${normalizedBatches.length} groups) to ${totalTargeted} recipients (${sentCount} sent, ${failedCount} failed)`,
                failedCount > 0 && sentCount === 0 ? 'error' : (failedCount > 0 ? 'warning' : 'success'),
                {
                    batchesCount: normalizedBatches.length,
                    totalTargeted,
                    sentCount,
                    failedCount,
                    batches: batchesResults
                }
            );
        } catch (logErr) {
            console.warn('[Admin Campaigns] Audit log skipped:', logErr?.message || logErr);
        }

        return NextResponse.json({
            success: true,
            totalTargeted,
            sentCount,
            failedCount,
            errors,
            batchesResults
        });

    } catch (err) {
        console.error('[Admin Campaigns POST Error]:', err);
        return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
    }
}
