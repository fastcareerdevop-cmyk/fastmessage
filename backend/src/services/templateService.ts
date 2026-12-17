import { getPrisma } from '../config/db.js';

export interface TemplateInput {
  name: string;
  channel: 'whatsapp' | 'email';
  category?: string;
  subject?: string;
  messageBody: string;
  htmlBody?: string;
  attachments?: Array<{ filename: string; url: string; mimeType?: string }>;
  providerTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  status?: string;
}

export async function listTemplates(channel?: string) {
  const prisma = getPrisma();
  const where = channel && ['whatsapp', 'email'].includes(channel.toLowerCase())
    ? { channel: channel.toLowerCase() }
    : {};

  return prisma.messageTemplate.findMany({
    where,
    orderBy: { updatedAt: 'desc' },
  });
}

export async function getTemplateById(id: string) {
  const prisma = getPrisma();
  return prisma.messageTemplate.findUnique({ where: { id } });
}

export async function createTemplate(input: TemplateInput) {
  const prisma = getPrisma();
  const channel = input.channel.toLowerCase() as 'whatsapp' | 'email';
  return prisma.messageTemplate.create({
    data: {
      name: input.name.trim(),
      channel,
      category: input.category?.trim() || 'General',
      subject: channel === 'email' ? input.subject?.trim() || '' : null,
      messageBody: input.messageBody,
      htmlBody: channel === 'email' ? input.htmlBody || null : null,
      attachments: input.attachments ? (input.attachments as any) : null,
      providerTemplateId: input.providerTemplateId?.trim() || null,
      whatsappTemplateName:
        channel === 'whatsapp'
          ? input.whatsappTemplateName?.trim() || input.providerTemplateId?.trim() || null
          : null,
      whatsappLanguage: input.whatsappLanguage?.trim() || 'en',
      status: input.status?.trim() || (channel === 'whatsapp' ? 'Approved' : 'Active'),
    },
  });
}

export async function updateTemplate(id: string, input: Partial<TemplateInput>) {
  const prisma = getPrisma();
  const existing = await prisma.messageTemplate.findUnique({ where: { id } });
  if (!existing) return null;

  const channel = (input.channel?.toLowerCase() || existing.channel) as 'whatsapp' | 'email';
  return prisma.messageTemplate.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.channel !== undefined ? { channel } : {}),
      ...(input.category !== undefined ? { category: input.category.trim() } : {}),
      ...(input.subject !== undefined
        ? { subject: channel === 'email' ? input.subject.trim() : null }
        : {}),
      ...(input.messageBody !== undefined ? { messageBody: input.messageBody } : {}),
      ...(input.htmlBody !== undefined
        ? { htmlBody: channel === 'email' ? input.htmlBody : null }
        : {}),
      ...(input.attachments !== undefined ? { attachments: input.attachments as any } : {}),
      ...(input.providerTemplateId !== undefined
        ? { providerTemplateId: input.providerTemplateId.trim() || null }
        : {}),
      ...(input.whatsappTemplateName !== undefined
        ? { whatsappTemplateName: input.whatsappTemplateName.trim() || null }
        : {}),
      ...(input.whatsappLanguage !== undefined
        ? { whatsappLanguage: input.whatsappLanguage.trim() || 'en' }
        : {}),
      ...(input.status !== undefined ? { status: input.status.trim() } : {}),
    },
  });
}

export async function deleteTemplate(id: string) {
  const prisma = getPrisma();
  return prisma.messageTemplate.delete({ where: { id } });
}

// Approved Teleobi templates become local WhatsApp templates. The body keeps {{1}}…{{n}};
// values are entered per campaign. Only templates created by this sync are ever updated.
export async function syncTeleobiTemplates(
  items: Array<{ name: string; language: string; category: string; text: string }>
) {
  const prisma = getPrisma();
  const counts = { created: 0, updated: 0, unchanged: 0 };
  for (const item of items) {
    const language = item.language || 'en';
    const providerTemplateId = `teleobi:${item.name}:${language}`;
    const existing = await prisma.messageTemplate.findFirst({
      where: { channel: 'whatsapp', providerTemplateId },
    });
    const data = {
      name: item.name,
      category: item.category || 'Teleobi',
      messageBody: item.text,
      whatsappTemplateName: item.name,
      whatsappLanguage: language,
      status: 'Approved',
    };
    if (!existing) {
      await prisma.messageTemplate.create({ data: { ...data, channel: 'whatsapp', providerTemplateId } });
      counts.created++;
    } else if (existing.messageBody !== data.messageBody || existing.status !== 'Approved' ||
        existing.category !== data.category) {
      // Changing the row blocks campaigns queued on the old body, which is intended.
      await prisma.messageTemplate.update({ where: { id: existing.id }, data });
      counts.updated++;
    } else {
      counts.unchanged++;
    }
  }
  return counts;
}
