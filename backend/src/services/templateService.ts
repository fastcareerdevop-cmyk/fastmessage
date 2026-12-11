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
