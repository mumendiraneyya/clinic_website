import { getPermalink, getAsset } from './utils/permalinks';

/** Blog category order - single source of truth for category ordering across the site.
 *  Dr Mumen's groups, in the order of his index (منشورات الموقع حسب الفئة); empty groups are left out
 *  until they have posts. */
export const blogCategoryOrder = [
  'التعريف والأحاديث العامة',
  'الجراحة العامة',
  'المريء',
  'الزائدة الدودية',
  'القناة الشرجية',
  'المرارة والقنوات الصفراويّة',
  'جدار البطن والفتوق',
  'الثدي',
  'موضوعات جراحية متنوّعة',
];

/** The English name Dr Mumen gives each group in his index (used by /llms.txt) */
export const blogCategoryEnglish: Record<string, string> = {
  'التعريف والأحاديث العامة': 'General',
  'الجراحة العامة': 'General Surgery',
  'المريء': 'Esophagus',
  'الزائدة الدودية': 'Vermiform Appendix',
  'القناة الشرجية': 'Anal Canal',
  'المرارة والقنوات الصفراويّة': 'Gall Bladder & Bile Ducts',
  'جدار البطن والفتوق': 'Abdominal Wall & Hernias',
  'الثدي': 'Breast',
  'موضوعات جراحية متنوّعة': 'Miscellaneous Surgical Topics',
};

/** Procedure category order + display titles — drives the "ماذا نعالج" menu and
 *  grouping. `key` matches the `category` field in each procedure's frontmatter. */
export const procedureCategoryOrder = [
  { key: 'hemorrhoids', title: 'البواسير' },
  { key: 'anal', title: 'القناة الشرجية' },
  { key: 'hernias', title: 'الفتوق' },
  { key: 'general', title: 'جراحات عامة' },
];

export const headerData = {
  links: [
    {
      text: 'عن العيادة',
      href: '/#hero-section',
      links: [
        {
          text: 'من نحن',
          href: '/#hero-section',
        },
        {
          text: 'أسئلة شائعة',
          href: '/#faq',
        },
        {
          text: 'قالوا عنا',
          href: '/#testimonials',
        },
        {
          text: 'مسيرتنا',
          href: '/مسيرتنا',
        },
      ],
    },
    {
      text: 'ماذا نعالج',
      href: '/#features',
    },
    {
      text: 'المنشورات',
      href: '/#posts',
    },
    {
      text: 'حجوزاتي',
      href: getPermalink('/bookings'),
      links: [
        {
          text: 'استشارة عن بعد',
          href: getPermalink('/video'),
        },
      ],
    },
    {
      text: 'أين تجدنا',
      href: '/#location',
    },
  ],
};

export const footerData = {
  links: [
    {
      title: 'Product',
      links: [
        { text: 'Features', href: '#' },
        { text: 'Security', href: '#' },
        { text: 'Team', href: '#' },
        { text: 'Enterprise', href: '#' },
        { text: 'Customer stories', href: '#' },
        { text: 'Pricing', href: '#' },
        { text: 'Resources', href: '#' },
      ],
    },
    {
      title: 'Platform',
      links: [
        { text: 'Developer API', href: '#' },
        { text: 'Partners', href: '#' },
        { text: 'Atom', href: '#' },
        { text: 'Electron', href: '#' },
        { text: 'AstroWind Desktop', href: '#' },
      ],
    },
    {
      title: 'Support',
      links: [
        { text: 'Docs', href: '#' },
        { text: 'Community Forum', href: '#' },
        { text: 'Professional Services', href: '#' },
        { text: 'Skills', href: '#' },
        { text: 'Status', href: '#' },
      ],
    },
    {
      title: 'Company',
      links: [
        { text: 'About', href: '#' },
        { text: 'Blog', href: '#' },
        { text: 'Careers', href: '#' },
        { text: 'Press', href: '#' },
        { text: 'Inclusion', href: '#' },
        { text: 'Social Impact', href: '#' },
        { text: 'Shop', href: '#' },
      ],
    },
  ],
  secondaryLinks: [
    { text: 'سياسة الخصوصية', href: getPermalink('/privacy') },
    { text: 'الشروط', href: getPermalink('/terms') },
    { text: 'حفظ البيانات', href: getPermalink('/data') },
  ],
  socialLinks: [
    { ariaLabel: 'Facebook', icon: 'tabler:brand-facebook', href: 'https://www.facebook.com/Abuobaydatajjarrah/' },
    { ariaLabel: 'Instagram', icon: 'tabler:brand-instagram', href: 'https://www.instagram.com/dr.mumen.diraneyya/' },
    { ariaLabel: 'YouTube', icon: 'tabler:brand-youtube', href: 'https://www.youtube.com/channel/UCe9xMNuVzNgEWvoui3nolRw' },
    { ariaLabel: 'Google Business', icon: 'tabler:brand-google', href: 'https://maps.app.goo.gl/RE3yv34U16Ssdezj7' },
    { ariaLabel: 'X', icon: 'tabler:brand-x', href: 'https://x.com/DrMumenDiraneya' },
    { ariaLabel: 'Tebcan', icon: 'brand-tebcan-alt', href: 'https://tebcan.com/ar/Jordan/dr/%D8%AF%D9%83%D8%AA%D9%88%D8%B1-%D9%85%D8%A4%D9%85%D9%86-%D9%85%D8%A3%D9%85%D9%88%D9%86-%D8%AF%D9%8A%D8%B1%D8%A7%D9%86%D9%8A%D8%A9-%D8%AC%D8%B1%D8%A7%D8%AD%D8%A9-%D8%B9%D8%A7%D9%85%D8%A9_2822' },
    { ariaLabel: 'RSS', icon: 'tabler:rss', href: getAsset('/rss.xml') },
  ],
  footNote: `
    قالب رياح أسترو والذي بني عليه هذا الموقع هو من صنع <a class="text-tertiary underline dark:text-muted" href="https://github.com/arthelokyo"> Arthelokyo</a>. أما الجهة المصممة لهذا الموقع فهي <a class="text-tertiary underline dark:text-muted" href='https://orwa.tech'>وكالة عروة التقنية</a>.`,
};
