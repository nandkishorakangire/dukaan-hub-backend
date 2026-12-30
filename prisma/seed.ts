import { ensureDatabaseUrlEnv } from '../src/config/database-url';
ensureDatabaseUrlEnv();

import {
  AdMediaType,
  CouponType,
  OrderStatus,
  PaymentMode,
  PaymentProvider,
  PaymentStatus,
  PrismaClient,
  Role,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as bcrypt from 'bcryptjs';
import { publicAssetUrl } from '../src/uploads/public-asset-url';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
const DEMO_PASSWORD = 'Password123!';

/**
 * Short public clips used as relatable placeholders for carousel video playback.
 * These hosts serve browser-playable MP4s; the old Google sample bucket returned
 * 403 / ERR_BLOCKED_BY_ORB in the web app.
 */
const DEMO_CAROUSEL_VIDEOS = {
  storeTour: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  productPick: 'https://www.w3schools.com/html/mov_bbb.mp4',
  dealReel: 'https://media.w3.org/2010/05/bunny/trailer.mp4',
  bakeryPick: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
  homeTour: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
};

/** Kept only on Sharma Kirana Store's marketplace carousel; stored in the DB. */
const SHARMA_KIRANA_VIDEO = DEMO_CAROUSEL_VIDEOS.storeTour;

type ProductSeed = {
  name: string;
  description?: string;
  price: number;
  mrp?: number;
  listing_type?: 'product' | 'service';
  duration_minutes?: number;
  delivery_eta_minutes?: number;
  is_veg?: boolean;
  stock_quantity: number;
  image_url?: string;
  image_width?: number;
  image_height?: number;
  image_bg_color?: string;
  category?: string;
};

type MarketplaceSeed = {
  slug: string;
  ownerEmail: string;
  name: string;
  description: string;
  logo_url: string;
  banner_url: string;
  images: string[];
  videos?: string[];
  video_orientations?: ('landscape' | 'portrait' | '')[];
  amenities: string[];
  category: string;
  template?: string;
  ownership?: string;
  operation?: string;
  seller_model?: string;
  business_model?: string;
  customer_segment?: string;
  transaction_model?: string;
  sales_channel?: string;
  delivery_eta_minutes?: number;
  address: string;
  phone: string;
  rating: number;
  ratings_count: number;
  trend_score: number;
  is_featured: boolean;
  upi_id?: string;
  payment_qr_url?: string;
  accepts_internal_payments: boolean;
  timings: { day: string; open: string; close: string }[];
  products: ProductSeed[];
};

const USERS: {
  email: string;
  name: string;
  first_name: string;
  middle_name?: string;
  last_name: string;
  phone: string;
  role: Role;
  roles: Role[];
}[] = [
  {
    email: 'admin@dukaanhub.local',
    name: 'DukaanHub Admin',
    first_name: 'DukaanHub',
    last_name: 'Admin',
    phone: '9000000000',
    role: Role.admin,
    // Cumulative roles: an admin is also a seller, and a seller is also a buyer.
    roles: [Role.admin, Role.buyer, Role.seller],
  },
  {
    email: 'seller@dukaanhub.local',
    name: 'Rakesh Sharma',
    first_name: 'Rakesh',
    last_name: 'Sharma',
    phone: '9876543210',
    role: Role.seller,
    roles: [Role.buyer, Role.seller],
  },
  {
    email: 'seller2@dukaanhub.local',
    name: 'Meera Kapoor',
    first_name: 'Meera',
    last_name: 'Kapoor',
    phone: '9876500001',
    role: Role.seller,
    roles: [Role.buyer, Role.seller],
  },
  {
    email: 'seller3@dukaanhub.local',
    name: 'Arjun Verma',
    first_name: 'Arjun',
    last_name: 'Verma',
    phone: '9999900001',
    role: Role.seller,
    roles: [Role.buyer, Role.seller],
  },
  {
    email: 'buyer@dukaanhub.local',
    name: 'Demo Buyer',
    first_name: 'Demo',
    last_name: 'Buyer',
    phone: '9812345678',
    role: Role.buyer,
    roles: [Role.buyer],
  },
  {
    email: 'buyer2@dukaanhub.local',
    name: 'Riya Singh',
    first_name: 'Riya',
    last_name: 'Singh',
    phone: '9812345679',
    role: Role.buyer,
    roles: [Role.buyer],
  },
];

const CATEGORIES: {
  name: string;
  slug: string;
  icon: string;
  emoji: string;
  sort_order: number;
  children?: {
    name: string;
    slug: string;
    icon: string;
    emoji: string;
    sort_order: number;
  }[];
}[] = [
  {
    name: 'Grocery',
    slug: 'grocery',
    icon: 'basket',
    emoji: '🛒',
    sort_order: 1,
    children: [
      { name: 'Rice & Grains', slug: 'rice-grains', icon: 'rice', emoji: '🌾', sort_order: 1 },
      { name: 'Oils', slug: 'oils', icon: 'oil', emoji: '🫒', sort_order: 2 },
      { name: 'Beverages', slug: 'beverages', icon: 'cup', emoji: '🥤', sort_order: 3 },
      { name: 'Dairy & Bakery', slug: 'dairy-bakery', icon: 'milk', emoji: '🥛', sort_order: 4 },
      { name: 'Snacks', slug: 'snacks', icon: 'chip', emoji: '🍪', sort_order: 5 },
      {
        name: 'Fruits & Vegetables',
        slug: 'fruits-vegetables',
        icon: 'carrot',
        emoji: '🥕',
        sort_order: 6,
      },
      { name: 'Household', slug: 'household', icon: 'box', emoji: '🧴', sort_order: 7 },
    ],
  },
  {
    name: 'Fashion',
    slug: 'fashion',
    icon: 'shirt',
    emoji: '👗',
    sort_order: 2,
    children: [
      { name: 'Ethnic Wear', slug: 'ethnic-wear', icon: 'dress', emoji: '👗', sort_order: 1 },
      { name: 'Bags', slug: 'bags', icon: 'bag', emoji: '👜', sort_order: 2 },
      { name: 'Western Wear', slug: 'western-wear', icon: 'tshirt', emoji: '👚', sort_order: 3 },
      { name: 'Footwear', slug: 'footwear', icon: 'shoe', emoji: '👟', sort_order: 4 },
      { name: 'Jewellery', slug: 'jewellery', icon: 'gem', emoji: '💍', sort_order: 5 },
    ],
  },
  {
    name: 'Electronics',
    slug: 'electronics',
    icon: 'phone',
    emoji: '📱',
    sort_order: 3,
    children: [
      { name: 'Audio', slug: 'audio', icon: 'headphones', emoji: '🎧', sort_order: 1 },
      {
        name: 'Phone Accessories',
        slug: 'phone-accessories',
        icon: 'cable',
        emoji: '🔌',
        sort_order: 2,
      },
      { name: 'Mobiles', slug: 'mobiles', icon: 'phone', emoji: '📱', sort_order: 3 },
      { name: 'Computers', slug: 'computers', icon: 'laptop', emoji: '💻', sort_order: 4 },
      {
        name: 'Home Appliances',
        slug: 'home-appliances',
        icon: 'plug',
        emoji: '🧺',
        sort_order: 5,
      },
    ],
  },
  {
    name: 'Food',
    slug: 'food',
    icon: 'cake',
    emoji: '🍔',
    sort_order: 4,
    children: [
      { name: 'Cakes', slug: 'cakes', icon: 'cake', emoji: '🎂', sort_order: 1 },
      { name: 'Bakery', slug: 'bakery', icon: 'bread', emoji: '🥐', sort_order: 2 },
      { name: 'Meals', slug: 'meals', icon: 'utensils', emoji: '🍽️', sort_order: 3 },
      { name: 'Snacks', slug: 'snacks-food', icon: 'chip', emoji: '🍪', sort_order: 4 },
      { name: 'Beverages', slug: 'beverages-food', icon: 'cup', emoji: '🥤', sort_order: 5 },
    ],
  },
  {
    name: 'Home',
    slug: 'home',
    icon: 'home',
    emoji: '🏠',
    sort_order: 5,
    children: [
      { name: 'Furniture', slug: 'furniture', icon: 'couch', emoji: '🪑', sort_order: 1 },
      { name: 'Decor', slug: 'decor', icon: 'lamp', emoji: '🖼️', sort_order: 2 },
      { name: 'Kitchen', slug: 'kitchen', icon: 'pan', emoji: '🍳', sort_order: 3 },
      { name: 'Bedding', slug: 'bedding', icon: 'bed', emoji: '🛏️', sort_order: 4 },
      { name: 'Lighting', slug: 'lighting', icon: 'lightbulb', emoji: '💡', sort_order: 5 },
    ],
  },
  {
    name: 'Health',
    slug: 'health',
    icon: 'heart',
    emoji: '💊',
    sort_order: 6,
    children: [
      { name: 'Protein', slug: 'protein', icon: 'dumbbell', emoji: '💪', sort_order: 1 },
      { name: 'Medicines', slug: 'medicines', icon: 'pill', emoji: '💊', sort_order: 2 },
      { name: 'Wellness', slug: 'wellness', icon: 'leaf', emoji: '🌿', sort_order: 3 },
      { name: 'Personal Care', slug: 'personal-care', icon: 'brush', emoji: '🧼', sort_order: 4 },
      { name: 'Fitness', slug: 'fitness', icon: 'barbell', emoji: '🏋️', sort_order: 5 },
    ],
  },
  {
    name: 'Beauty',
    slug: 'beauty',
    icon: 'lipstick',
    emoji: '💄',
    sort_order: 7,
    children: [
      { name: 'Skincare', slug: 'skincare', icon: 'face', emoji: '🧴', sort_order: 1 },
      { name: 'Makeup', slug: 'makeup', icon: 'palette', emoji: '💄', sort_order: 2 },
      { name: 'Haircare', slug: 'haircare', icon: 'hair', emoji: '💇', sort_order: 3 },
      { name: 'Fragrances', slug: 'fragrances', icon: 'spray', emoji: '🌸', sort_order: 4 },
    ],
  },
  {
    name: 'Stationery',
    slug: 'stationery',
    icon: 'notebook',
    emoji: '✏️',
    sort_order: 8,
    children: [
      { name: 'Notebooks', slug: 'notebooks', icon: 'notebook', emoji: '📓', sort_order: 1 },
      { name: 'Pens & Pencils', slug: 'pens-pencils', icon: 'pen', emoji: '✏️', sort_order: 2 },
      {
        name: 'Office Supplies',
        slug: 'office-supplies',
        icon: 'folder',
        emoji: '📎',
        sort_order: 3,
      },
      { name: 'Art Supplies', slug: 'art-supplies', icon: 'palette', emoji: '🎨', sort_order: 4 },
    ],
  },
  {
    name: 'Services',
    slug: 'services',
    icon: 'tools',
    emoji: '🛠️',
    sort_order: 9,
    children: [
      { name: 'Repairs', slug: 'repairs', icon: 'wrench', emoji: '🔧', sort_order: 1 },
      { name: 'Cleaning', slug: 'cleaning', icon: 'mop', emoji: '🧹', sort_order: 2 },
      { name: 'Delivery', slug: 'delivery', icon: 'truck', emoji: '🚚', sort_order: 3 },
      {
        name: 'Consulting',
        slug: 'consulting',
        icon: 'graduation-cap',
        emoji: '🤝',
        sort_order: 4,
      },
    ],
  },
  {
    name: 'Accessories',
    slug: 'accessories',
    icon: 'sparkles',
    emoji: '✨',
    sort_order: 10,
    children: [
      { name: 'Wallets', slug: 'wallets', icon: 'wallet', emoji: '👛', sort_order: 1 },
      { name: 'Belts', slug: 'belts', icon: 'circle', emoji: '🪢', sort_order: 2 },
      { name: 'Sunglasses', slug: 'sunglasses', icon: 'glasses', emoji: '🕶️', sort_order: 3 },
      { name: 'Watches', slug: 'watches', icon: 'watch', emoji: '⌚', sort_order: 4 },
    ],
  },
];

const MARKETPLACES: MarketplaceSeed[] = [
  {
    slug: 'sharma-kirana',
    ownerEmail: 'seller@dukaanhub.local',
    name: 'Sharma Kirana Store',
    description: 'Daily essentials, groceries and snacks at best prices.',
    logo_url:
      'https://images.unsplash.com/photo-1542838132-92c53300491e?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&q=72&auto=format&fit=crop',
      'https://images.unsplash.com/photo-1578916171728-46686eac8d58?w=800&q=72&auto=format&fit=crop',
      'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?w=800&q=72&auto=format&fit=crop',
    ],
    videos: [SHARMA_KIRANA_VIDEO],
    video_orientations: ['landscape'],
    amenities: ['Free delivery', 'Cash on delivery', 'Same-day delivery'],
    category: 'Grocery',
    delivery_eta_minutes: 45,
    template: 'retail_store',
    address: 'Sector 12, Noida',
    phone: '9876543210',
    rating: 4.6,
    ratings_count: 312,
    trend_score: 920,
    is_featured: true,
    upi_id: 'sharmakirana@upi',
    payment_qr_url:
      'https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=sharmakirana@upi',
    accepts_internal_payments: true,
    timings: [
      { day: 'Mon-Sat', open: '08:00', close: '22:00' },
      { day: 'Sun', open: '09:00', close: '21:00' },
    ],
    products: [
      {
        name: 'Basmati Rice 5kg',
        description: 'Long-grain aged basmati rice.',
        delivery_eta_minutes: 90,
        price: 420,
        mrp: 520,
        stock_quantity: 50,
        image_url:
          'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#E8DCC8',
        category: 'rice-grains',
      },
      {
        name: 'Sunflower Oil 1L',
        price: 165,
        mrp: 190,
        stock_quantity: 80,
        image_url:
          'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 555,
        image_bg_color: '#E9C46A',
        category: 'oils',
      },
      {
        name: 'Tea 500g',
        delivery_eta_minutes: 30,
        price: 210,
        stock_quantity: 40,
        image_url:
          'https://images.unsplash.com/photo-1564890369478-c89ca6d9cde9?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#C89F5F',
        category: 'beverages',
      },
      {
        name: 'Watermelon 1kg',
        price: 48,
        stock_quantity: 100,
        image_url:
          'https://images.unsplash.com/photo-1587049352846-4a222e784d38?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 400,
        image_bg_color: '#EDE7E0',
      },
      {
        name: 'Fresh Fruits Basket',
        description: 'Seasonal fresh fruits, handpicked daily.',
        price: 249,
        mrp: 349,
        stock_quantity: 40,
        image_url:
          'https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#F3E8D2',
        category: 'fruits-vegetables',
      },
      {
        name: 'Supermarket Essentials Pack',
        description: 'Weekly grocery essentials combo.',
        price: 499,
        mrp: 699,
        stock_quantity: 30,
        image_url:
          'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#E5E7EB',
        category: 'household',
      },
    ],
  },
  {
    slug: 'trendy-threads',
    ownerEmail: 'seller2@dukaanhub.local',
    name: 'Trendy Threads Boutique',
    description: 'Ethnic and western wear for women.',
    logo_url:
      'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=800&q=72&auto=format&fit=crop',
      'https://images.unsplash.com/photo-1469334031218-e382a71b716b?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Doorstep delivery', 'Easy returns', 'Paid delivery'],
    category: 'Fashion',
    delivery_eta_minutes: 4320,
    template: 'individual_store',
    ownership: 'individual',
    address: 'Lajpat Nagar, Delhi',
    phone: '9876500001',
    rating: 4.4,
    ratings_count: 188,
    trend_score: 740,
    is_featured: true,
    upi_id: 'trendythreads@upi',
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sun', open: '10:00', close: '21:00' }],
    products: [
      {
        name: 'Kurti Set',
        price: 899,
        mrp: 1299,
        stock_quantity: 20,
        image_url:
          'https://images.unsplash.com/photo-1595777457583-95e059d581b8?w=400&q=72&auto=format&fit=crop',
        image_bg_color: '#C9A7A0',
        category: 'ethnic-wear',
      },
      {
        name: 'Saree',
        price: 1499,
        mrp: 1999,
        stock_quantity: 12,
        image_url:
          'https://images.unsplash.com/photo-1610030469983-98e550d6193c?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 600,
        image_bg_color: '#A3546E',
        category: 'ethnic-wear',
      },
      {
        name: 'Handbag',
        price: 699,
        stock_quantity: 18,
        image_url:
          'https://images.unsplash.com/photo-1584917865442-de89df76afd3?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 533,
        image_bg_color: '#B08968',
        category: 'bags',
      },
      {
        name: 'Shopping Day Outfit',
        description: 'Ready-to-wear outfit for a day out.',
        price: 799,
        mrp: 1299,
        stock_quantity: 20,
        image_url:
          'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 600,
        image_bg_color: '#7F1D1D',
        category: 'western-wear',
      },
      {
        name: 'Street Style Look',
        description: 'Bold street-style co-ord set.',
        price: 999,
        mrp: 1599,
        stock_quantity: 12,
        image_url:
          'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 600,
        image_bg_color: '#0F766E',
        category: 'western-wear',
      },
      {
        name: 'Summer Collection Edit',
        description: 'Breezy summer picks, new season.',
        price: 1299,
        mrp: 1899,
        stock_quantity: 10,
        image_url:
          'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#F5F0E8',
        category: 'western-wear',
      },
    ],
  },
  {
    slug: 'techzone',
    ownerEmail: 'seller3@dukaanhub.local',
    name: 'TechZone Electronics',
    description: 'Mobiles, accessories and gadgets.',
    logo_url:
      'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Warranty provided', 'Installation support', 'Cash on delivery'],
    category: 'Electronics',
    delivery_eta_minutes: 1440,
    template: 'retail_store',
    address: 'Gurugram',
    phone: '9999900001',
    rating: 4.7,
    ratings_count: 540,
    trend_score: 880,
    is_featured: false,
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sun', open: '10:00', close: '20:00' }],
    products: [
      {
        name: 'Wireless Earbuds',
        price: 1299,
        mrp: 1999,
        stock_quantity: 30,
        image_url:
          'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 225,
        image_bg_color: '#3F4750',
        category: 'audio',
      },
      {
        name: 'Phone Case',
        price: 299,
        stock_quantity: 60,
        image_url:
          'https://images.unsplash.com/photo-1592899677977-9c10ca588bbd?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 707,
        image_bg_color: '#6B7280',
        category: 'phone-accessories',
      },
      {
        name: 'Wireless Headphones',
        description: 'Over-ear headphones with deep bass.',
        price: 1499,
        mrp: 2499,
        stock_quantity: 35,
        image_url:
          'https://images.unsplash.com/photo-1583394838336-acd977736f90?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 400,
        image_bg_color: '#E5E7EB',
        category: 'audio',
      },
      {
        name: 'Smartphone Pro',
        description: 'Latest smartphone with all-day battery.',
        price: 15999,
        mrp: 19999,
        stock_quantity: 15,
        image_url:
          'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#E0F2FE',
        category: 'mobiles',
      },
    ],
  },
  {
    slug: 'freshbake',
    ownerEmail: 'seller@dukaanhub.local',
    name: 'FreshBake Bakery',
    description: 'Cakes, breads and fresh pastries.',
    logo_url:
      'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Same-day delivery', 'Cash on delivery'],
    category: 'Food',
    delivery_eta_minutes: 60,
    template: 'manufacturer_store',
    business_model: 'manufacturer',
    address: 'Indirapuram',
    phone: '9123456789',
    rating: 4.8,
    ratings_count: 420,
    trend_score: 950,
    is_featured: true,
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sun', open: '07:00', close: '23:00' }],
    products: [
      {
        name: 'Chocolate Cake 1kg',
        is_veg: true,
        description: 'Rich Belgian chocolate ganache.',
        price: 650,
        mrp: 800,
        stock_quantity: 10,
        image_url:
          'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 294,
        image_bg_color: '#5A3825',
        category: 'cakes',
      },
      {
        name: 'Garlic Bread',
        is_veg: true,
        price: 120,
        stock_quantity: 25,
        image_url:
          'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 266,
        image_bg_color: '#C99A5B',
        category: 'bakery',
      },
      {
        name: 'Margherita Pizza',
        is_veg: true,
        description: 'Wood-fired pizza with fresh basil.',
        price: 299,
        mrp: 399,
        stock_quantity: 20,
        image_url:
          'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#7C2D12',
        category: 'meals',
      },
      {
        name: 'Pasta Bowl',
        is_veg: true,
        description: 'Fresh pasta tossed in garden sauce.',
        price: 249,
        mrp: 329,
        stock_quantity: 18,
        image_url:
          'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 300,
        image_bg_color: '#F5F5DC',
        category: 'meals',
      },
      {
        name: 'Gourmet Burgers',
        is_veg: false,
        description: 'Double smashed patties, brioche buns.',
        price: 199,
        mrp: 279,
        stock_quantity: 22,
        image_url:
          'https://images.unsplash.com/photo-1521305916504-4a1121188589?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#92400E',
        category: 'meals',
      },
    ],
  },
  {
    slug: 'homedecor',
    ownerEmail: 'seller2@dukaanhub.local',
    name: 'Home Decor Studio',
    description: 'Handcrafted decor and gifts.',
    logo_url:
      'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Wholesaler discount', 'Bulk vending only', 'Paid delivery'],
    category: 'Home',
    delivery_eta_minutes: 2880,
    template: 'retail_store',
    address: 'Connaught Place',
    phone: '9000011111',
    rating: 4.3,
    ratings_count: 96,
    trend_score: 610,
    is_featured: false,
    upi_id: 'homedecor@upi',
    payment_qr_url: 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=homedecor@upi',
    accepts_internal_payments: false,
    timings: [{ day: 'Mon-Sat', open: '10:00', close: '19:00' }],
    products: [
      {
        name: 'Wall Hanging',
        price: 799,
        stock_quantity: 15,
        image_url:
          'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#8C7A6B',
        category: 'decor',
      },
      {
        name: 'Accent Lounge Chair',
        description: 'Mustard accent chair for your reading corner.',
        price: 4999,
        mrp: 6999,
        stock_quantity: 8,
        image_url:
          'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#E7E5E4',
        category: 'furniture',
      },
      {
        name: 'Modern Kitchen Essentials',
        description: 'Complete modern kitchen starter set.',
        price: 2499,
        mrp: 3499,
        stock_quantity: 14,
        image_url:
          'https://images.unsplash.com/photo-1556911220-bff31c812dba?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#E5E7EB',
        category: 'kitchen',
      },
    ],
  },
  {
    slug: 'fitfuel',
    ownerEmail: 'seller3@dukaanhub.local',
    name: 'FitFuel Supplements',
    description: 'Protein, vitamins and fitness gear.',
    logo_url:
      'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Free delivery', 'Cash on delivery'],
    category: 'Health',
    delivery_eta_minutes: 720,
    template: 'retail_store',
    address: 'Sector 62, Noida',
    phone: '9876000000',
    rating: 4.5,
    ratings_count: 230,
    trend_score: 790,
    is_featured: false,
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sun', open: '09:00', close: '21:00' }],
    products: [
      {
        name: 'Whey Protein 1kg',
        price: 1899,
        mrp: 2499,
        stock_quantity: 25,
        image_url:
          'https://images.unsplash.com/photo-1579722821273-0f6c7d44362f?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 600,
        image_bg_color: '#4B5563',
        category: 'protein',
      },
      {
        name: 'Daily Vitamin Pack',
        description: 'Multivitamin strips for everyday wellness.',
        price: 349,
        mrp: 499,
        stock_quantity: 60,
        image_url:
          'https://images.unsplash.com/photo-1631549916768-4119b2e5f926?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#DBEAFE',
        category: 'medicines',
      },
      {
        name: 'Everyday Medicines Kit',
        description: 'First-aid and everyday medicine essentials.',
        price: 199,
        mrp: 299,
        stock_quantity: 80,
        image_url:
          'https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#BFDBFE',
        category: 'medicines',
      },
    ],
  },
  {
    slug: 'glowkart-beauty',
    ownerEmail: 'seller2@dukaanhub.local',
    name: 'GlowKart Beauty',
    description: 'Makeup, skincare and personal care essentials.',
    logo_url:
      'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=800&q=72&auto=format&fit=crop',
      'https://images.unsplash.com/photo-1571781926291-c477ebfd024b?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Free delivery', 'Easy returns', 'Cash on delivery'],
    category: 'Beauty',
    delivery_eta_minutes: 1440,
    template: 'retail_store',
    address: 'Karol Bagh, Delhi',
    phone: '9811100001',
    rating: 4.5,
    ratings_count: 210,
    trend_score: 760,
    is_featured: false,
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sun', open: '10:00', close: '21:00' }],
    products: [
      {
        name: 'Makeup Essentials Kit',
        description: 'Complete everyday makeup palette and tools.',
        price: 899,
        mrp: 1299,
        stock_quantity: 25,
        image_url:
          'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#FBCFE8',
        category: 'makeup',
      },
      {
        name: 'Skin Care Set',
        description: 'Cleanser, serum and moisturiser routine set.',
        price: 749,
        mrp: 1099,
        stock_quantity: 30,
        image_url:
          'https://images.unsplash.com/photo-1571781926291-c477ebfd024b?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#E9D5FF',
        category: 'skincare',
      },
      {
        name: 'Glow Serum Treatment',
        description: 'Vitamin-C glow serum for daily care.',
        price: 599,
        mrp: 899,
        stock_quantity: 40,
        image_url:
          'https://images.unsplash.com/photo-1515377905703-c4788e51af15?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#1F2937',
        category: 'skincare',
      },
    ],
  },
  {
    slug: 'papernest-stationery',
    ownerEmail: 'seller3@dukaanhub.local',
    name: 'PaperNest Stationery',
    description: 'Notebooks, pens and office supplies.',
    logo_url:
      'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?w=800&q=72&auto=format&fit=crop',
      'https://images.unsplash.com/photo-1517842645767-c639042777db?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Same-day delivery', 'Cash on delivery', 'Wholesaler discount'],
    category: 'Stationery',
    delivery_eta_minutes: 2880,
    template: 'wholesaler_store',
    business_model: 'wholesaler',
    transaction_model: 'bulk',
    address: 'Nehru Place, Delhi',
    phone: '9811100002',
    rating: 4.3,
    ratings_count: 140,
    trend_score: 640,
    is_featured: false,
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sat', open: '09:00', close: '20:00' }],
    products: [
      {
        name: 'Stationery Kit',
        description: 'Complete pen, colours and office kit.',
        price: 499,
        mrp: 699,
        stock_quantity: 50,
        image_url:
          'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#FDE68A',
        category: 'office-supplies',
      },
      {
        name: 'Notebook & Pen Set',
        description: 'Ruled notebook with fountain pen combo.',
        price: 299,
        mrp: 449,
        stock_quantity: 70,
        image_url:
          'https://images.unsplash.com/photo-1517842645767-c639042777db?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#FEF3C7',
        category: 'notebooks',
      },
    ],
  },
  {
    slug: 'quickfix-services',
    ownerEmail: 'seller@dukaanhub.local',
    name: 'QuickFix Services',
    description: 'Home cleaning, repairs and handy services at your doorstep.',
    logo_url:
      'https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=200&q=72&auto=format&fit=crop',
    banner_url:
      'https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=800&q=72&auto=format&fit=crop',
    images: [
      'https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=800&q=72&auto=format&fit=crop',
      'https://images.unsplash.com/photo-1621905251189-08b45d6a269e?w=800&q=72&auto=format&fit=crop',
    ],
    amenities: ['Cash on delivery', 'Same-day delivery'],
    category: 'Services',
    business_model: 'trader',
    address: 'Sector 18, Noida',
    phone: '9811100003',
    rating: 4.6,
    ratings_count: 320,
    trend_score: 830,
    is_featured: true,
    upi_id: 'quickfix@upi',
    accepts_internal_payments: true,
    timings: [{ day: 'Mon-Sun', open: '08:00', close: '21:00' }],
    products: [
      {
        name: 'Home Deep Cleaning',
        description: 'Professional deep cleaning for flats and homes.',
        price: 1499,
        mrp: 1999,
        listing_type: 'service',
        duration_minutes: 180,
        stock_quantity: 20,
        image_url:
          'https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#CCFBF1',
        category: 'cleaning',
      },
      {
        name: 'Electrician Visit',
        description: 'Certified electrician for home repairs and fitting.',
        price: 399,
        mrp: 599,
        listing_type: 'service',
        duration_minutes: 60,
        stock_quantity: 30,
        image_url:
          'https://images.unsplash.com/photo-1621905251189-08b45d6a269e?w=400&q=72&auto=format&fit=crop',
        image_width: 400,
        image_height: 267,
        image_bg_color: '#FEF3C7',
        category: 'repairs',
      },
    ],
  },
];

const COUPONS = [
  {
    code: 'SAVE10',
    title: '10% OFF',
    description: 'Get 10% off up to ₹100 on orders above ₹500',
    type: CouponType.percent,
    value: 10,
    max_discount: 100,
    min_order: 500,
  },
  {
    code: 'FLAT50',
    title: '₹50 OFF',
    description: 'Flat ₹50 off on orders above ₹300',
    type: CouponType.flat,
    value: 50,
    max_discount: null,
    min_order: 300,
  },
  {
    code: 'NEWUSER',
    title: '15% OFF',
    description: 'New users get 15% off (max ₹200)',
    type: CouponType.percent,
    value: 15,
    max_discount: 200,
    min_order: 0,
  },
];

async function seed(): Promise<void> {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const users = new Map<string, string>();
  for (const user of USERS) {
    const record = await prisma.user.upsert({
      where: { email: user.email },
      update: {
        name: user.name,
        first_name: user.first_name,
        middle_name: user.middle_name ?? null,
        last_name: user.last_name,
        phone: user.phone,
        role: user.role,
        roles: user.roles,
        password_hash: passwordHash,
      },
      create: {
        email: user.email,
        name: user.name,
        first_name: user.first_name,
        middle_name: user.middle_name ?? null,
        last_name: user.last_name,
        phone: user.phone,
        role: user.role,
        roles: user.roles,
        password_hash: passwordHash,
      },
    });
    users.set(record.email, record.id);
  }

  const categoryIds = new Map<string, string>();
  for (const parent of CATEGORIES) {
    const parentRecord = await prisma.category.upsert({
      where: { slug: parent.slug },
      update: {
        name: parent.name,
        icon: parent.icon,
        emoji: parent.emoji,
        sort_order: parent.sort_order,
        // A slug can move from a child to a root category (e.g. Accessories);
        // clear the old parent so the re-seed actually detaches it.
        parent_id: null,
      },
      create: {
        name: parent.name,
        slug: parent.slug,
        icon: parent.icon,
        emoji: parent.emoji,
        sort_order: parent.sort_order,
      },
    });
    categoryIds.set(parent.slug, parentRecord.id);

    for (const child of parent.children ?? []) {
      const childRecord = await prisma.category.upsert({
        where: { slug: child.slug },
        update: {
          name: child.name,
          icon: child.icon,
          emoji: child.emoji,
          sort_order: child.sort_order,
          parent_id: parentRecord.id,
        },
        create: {
          name: child.name,
          slug: child.slug,
          icon: child.icon,
          emoji: child.emoji,
          sort_order: child.sort_order,
          parent_id: parentRecord.id,
        },
      });
      categoryIds.set(child.slug, childRecord.id);
    }
  }

  // Seeding upserts by slug, so categories that were renamed/split leave their
  // old rows behind (e.g. Fashion > Bags & Accessories after Accessories became
  // its own root). Remove known legacy rows so re-seeding converges to the tree
  // above; Product.category_id is onDelete: SetNull.
  const LEGACY_CATEGORY_SLUGS = ['bags-accessories'];
  await prisma.category.deleteMany({ where: { slug: { in: LEGACY_CATEGORY_SLUGS } } });

  const marketplaces = new Map<string, { id: string; ownerId: string }>();
  const products = new Map<string, string>();
  for (const seedMarketplace of MARKETPLACES) {
    const ownerId = users.get(seedMarketplace.ownerEmail);
    if (!ownerId) throw new Error(`Missing owner ${seedMarketplace.ownerEmail}`);

    const data = {
      owner_id: ownerId,
      name: seedMarketplace.name,
      description: seedMarketplace.description,
      logo_url: seedMarketplace.logo_url,
      banner_url: seedMarketplace.banner_url,
      images: seedMarketplace.images,
      videos: seedMarketplace.videos ?? [],
      video_orientations: seedMarketplace.video_orientations ?? [],
      amenities: seedMarketplace.amenities,
      category: seedMarketplace.category,
      template: seedMarketplace.template ?? null,
      ownership: seedMarketplace.ownership ?? 'company',
      operation: seedMarketplace.operation ?? 'self_operated',
      seller_model: seedMarketplace.seller_model ?? 'single_vendor',
      business_model: seedMarketplace.business_model ?? 'retailer',
      customer_segment: seedMarketplace.customer_segment ?? 'b2c',
      transaction_model: seedMarketplace.transaction_model ?? 'direct',
      sales_channel: seedMarketplace.sales_channel ?? 'online',
      delivery_eta_minutes: seedMarketplace.delivery_eta_minutes ?? null,
      address: seedMarketplace.address,
      phone: seedMarketplace.phone,
      timings: seedMarketplace.timings,
      rating: seedMarketplace.rating,
      ratings_count: seedMarketplace.ratings_count,
      trend_score: seedMarketplace.trend_score,
      is_featured: seedMarketplace.is_featured,
      upi_id: seedMarketplace.upi_id ?? null,
      payment_qr_url: seedMarketplace.payment_qr_url ?? null,
      accepts_internal_payments: seedMarketplace.accepts_internal_payments,
    };

    const marketplace = await prisma.marketplace.upsert({
      where: { slug: seedMarketplace.slug },
      update: data,
      create: { slug: seedMarketplace.slug, ...data },
    });
    marketplaces.set(seedMarketplace.slug, { id: marketplace.id, ownerId });

    await prisma.marketplacePage.upsert({
      where: { marketplace_id_slug: { marketplace_id: marketplace.id, slug: 'about-us' } },
      update: {
        title: 'About Us',
        content: `${seedMarketplace.name} has been serving customers in ${seedMarketplace.address}.`,
        images: [seedMarketplace.banner_url],
        is_published: true,
      },
      create: {
        marketplace_id: marketplace.id,
        title: 'About Us',
        slug: 'about-us',
        content: `${seedMarketplace.name} has been serving customers in ${seedMarketplace.address}.`,
        images: [seedMarketplace.banner_url],
        is_published: true,
      },
    });

    await prisma.marketplacePage.upsert({
      where: { marketplace_id_slug: { marketplace_id: marketplace.id, slug: 'returns' } },
      update: {
        title: 'Returns & Refunds',
        content: 'Contact the store within 24 hours for issues.',
        is_published: true,
      },
      create: {
        marketplace_id: marketplace.id,
        title: 'Returns & Refunds',
        slug: 'returns',
        content: 'Contact the store within 24 hours for issues.',
        is_published: true,
      },
    });

    for (const seedProduct of seedMarketplace.products) {
      const existing = await prisma.product.findFirst({
        where: { marketplace_id: marketplace.id, name: seedProduct.name },
        select: { id: true },
      });
      const productData = {
        marketplace_id: marketplace.id,
        name: seedProduct.name,
        description: seedProduct.description ?? null,
        price: seedProduct.price,
        mrp: seedProduct.mrp ?? null,
        listing_type: seedProduct.listing_type ?? 'product',
        duration_minutes: seedProduct.duration_minutes ?? null,
        delivery_eta_minutes:
          seedProduct.listing_type === 'service'
            ? null
            : (seedProduct.delivery_eta_minutes ?? null),
        is_veg: seedProduct.listing_type === 'service' ? null : (seedProduct.is_veg ?? null),
        stock_quantity: seedProduct.stock_quantity,
        image_url: seedProduct.image_url ?? null,
        image_width: seedProduct.image_width ?? null,
        image_height: seedProduct.image_height ?? null,
        image_bg_color: seedProduct.image_bg_color ?? null,
        category_id: seedProduct.category ? (categoryIds.get(seedProduct.category) ?? null) : null,
        is_active: true,
      };

      const product = existing
        ? await prisma.product.update({ where: { id: existing.id }, data: productData })
        : await prisma.product.create({ data: productData });
      products.set(`${seedMarketplace.slug}:${seedProduct.name}`, product.id);
    }
  }

  // Demo service booking: QuickFix electrician, confirmed tomorrow 10:00.
  const demoElectricianId = products.get('quickfix-services:Electrician Visit');
  const demoBuyerId = users.get('buyer@dukaanhub.local');
  const demoMarketplace = marketplaces.get('quickfix-services');
  if (demoElectricianId && demoBuyerId && demoMarketplace) {
    const scheduledAt = new Date();
    scheduledAt.setDate(scheduledAt.getDate() + 1);
    scheduledAt.setHours(10, 0, 0, 0);
    const existingBooking = await prisma.serviceBooking.findFirst({
      where: { product_id: demoElectricianId, buyer_id: demoBuyerId, scheduled_at: scheduledAt },
      select: { id: true, booking_number: true },
    });
    // Merged-format booking number (mirrors ServiceBookingsService): confirmed
    // status C, home H, scheduled S, unpaid U, booking B, seller tag QS.
    const demoPad = (n: number) => String(n).padStart(2, '0');
    const demoDatePart = `${scheduledAt.getFullYear()}${demoPad(scheduledAt.getMonth() + 1)}${demoPad(scheduledAt.getDate())}`;
    let demoHash = 5381;
    for (const ch of demoDatePart) demoHash = ((demoHash << 5) + demoHash + ch.charCodeAt(0)) >>> 0;
    const demoHex6 = demoHash.toString(16).toUpperCase().padStart(8, '0').slice(-6);
    const demoYearCount = await prisma.serviceBooking.count({
      where: {
        marketplace_id: demoMarketplace.id,
        scheduled_at: {
          gte: new Date(scheduledAt.getFullYear(), 0, 1),
          lt: new Date(scheduledAt.getFullYear() + 1, 0, 1),
          lte: scheduledAt,
        },
      },
    });
    const demoBookingNumber = `CHSUSQS-${demoDatePart}-${demoHex6}-${existingBooking ? Math.max(1, demoYearCount) : demoYearCount + 1}`;
    if (existingBooking) {
      if (existingBooking.booking_number !== demoBookingNumber) {
        await prisma.serviceBooking.update({
          where: { id: existingBooking.id },
          data: { booking_number: demoBookingNumber },
        });
      }
    } else {
      await prisma.serviceBooking.create({
        data: {
          booking_number: demoBookingNumber,
          product_id: demoElectricianId,
          marketplace_id: demoMarketplace.id,
          buyer_id: demoBuyerId,
          scheduled_at: scheduledAt,
          ends_at: new Date(scheduledAt.getTime() + 60 * 60_000),
          duration_minutes: 60,
          price: 399,
          status: 'confirmed',
          notes: 'Demo booking seeded.',
        },
      });
    }
  }

  for (const coupon of COUPONS) {
    await prisma.coupon.upsert({
      where: { code: coupon.code },
      update: {
        title: coupon.title,
        description: coupon.description,
        type: coupon.type,
        value: coupon.value,
        max_discount: coupon.max_discount,
        min_order: coupon.min_order,
        is_active: true,
      },
      create: {
        code: coupon.code,
        title: coupon.title,
        description: coupon.description,
        type: coupon.type,
        value: coupon.value,
        max_discount: coupon.max_discount,
        min_order: coupon.min_order,
        is_active: true,
      },
    });
  }

  const ads: {
    marketplaceSlug?: string;
    title: string;
    media_urls: string[];
    media_type: AdMediaType;
    poster_url?: string;
    thumbnail_urls?: string[];
    video_orientation?: 'landscape' | 'portrait';
    link_url?: string;
    category?: string;
    placement?: string;
    sort_order: number;
    duration_ms?: number;
    pausable?: boolean;
    auto_play?: boolean;
    show_sound_control?: boolean;
    muted?: boolean;
  }[] = [
    {
      marketplaceSlug: 'sharma-kirana',
      title: 'Fresh groceries in 30 minutes',
      media_urls: [DEMO_CAROUSEL_VIDEOS.productPick, DEMO_CAROUSEL_VIDEOS.dealReel],
      media_type: 'status_video',
      poster_url:
        'https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&q=72&auto=format&fit=crop',
      thumbnail_urls: [
        'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=800&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=800&q=72&auto=format&fit=crop',
      ],
      video_orientation: 'landscape',
      link_url: '/marketplace/sharma-kirana',
      sort_order: 1,
      // Status-style ad: one play click runs all three clips in this tile.
      duration_ms: 15000,
      pausable: true,
      auto_play: false,
      show_sound_control: false,
      muted: false,
    },
    {
      marketplaceSlug: 'freshbake',
      title: 'Same-day cakes & bakes',
      media_urls: [DEMO_CAROUSEL_VIDEOS.bakeryPick],
      media_type: 'video',
      poster_url:
        'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=800&q=72&auto=format&fit=crop',
      video_orientation: 'landscape',
      link_url: '/marketplace/freshbake',
      sort_order: 2,
      pausable: true,
      auto_play: true,
      show_sound_control: true,
      muted: true,
    },
    {
      marketplaceSlug: 'techzone',
      title: 'Latest audio deals',
      media_urls: [DEMO_CAROUSEL_VIDEOS.storeTour],
      media_type: 'video',
      poster_url:
        'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=800&q=72&auto=format&fit=crop',
      video_orientation: 'landscape',
      link_url: '/marketplace/techzone',
      sort_order: 3,
    },
    {
      marketplaceSlug: 'freshbake',
      title: 'Freshly baked today',
      media_urls: [
        'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1490645935967-10de6ba17061?w=800&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&q=72&auto=format&fit=crop',
      ],
      media_type: 'status_image',
      link_url: '/marketplace/freshbake',
      sort_order: 4,
      // Status photos: one play click runs all three photos in this tile.
      duration_ms: 5000,
      pausable: true,
      auto_play: false,
      show_sound_control: false,
      muted: true,
    },
    {
      marketplaceSlug: 'sharma-kirana',
      title: 'Everyday essentials',
      media_urls: [
        'https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&q=72&auto=format&fit=crop',
      ],
      media_type: 'image',
      link_url: '/marketplace/sharma-kirana',
      sort_order: 5,
      pausable: true,
      auto_play: true,
      show_sound_control: false,
      muted: true,
    },
  ];

  const now = new Date();
  const inThirtyDays = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  for (const ad of ads) {
    const marketplace = ad.marketplaceSlug ? marketplaces.get(ad.marketplaceSlug) : undefined;
    const existing = await prisma.ad.findFirst({
      where: { title: ad.title, marketplace_id: marketplace?.id ?? null },
      select: { id: true },
    });
    // Demo link URLs use the marketplace slug in the seed; store the id so the
    // client can open /marketplace/[id] directly.
    const linkUrl =
      ad.link_url && marketplace
        ? ad.link_url.replace(/\/marketplace\/[^/]+$/, `/marketplace/${marketplace.id}`)
        : (ad.link_url ?? null);
    const data = {
      marketplace_id: marketplace?.id ?? null,
      title: ad.title,
      media_urls: ad.media_urls,
      media_type: ad.media_type,
      poster_url: ad.poster_url ?? null,
      thumbnail_urls: ad.thumbnail_urls ?? (ad.poster_url ? [ad.poster_url] : []),
      video_orientation: ad.video_orientation ?? null,
      link_url: linkUrl,
      category: ad.category ?? null,
      placement: ad.placement ?? null,
      sort_order: ad.sort_order,
      duration_ms: ad.duration_ms ?? null,
      pausable: ad.pausable ?? true,
      auto_play:
        ad.media_type === 'status_image' || ad.media_type === 'status_video'
          ? false
          : (ad.auto_play ?? true),
      show_sound_control: ad.show_sound_control ?? true,
      muted: ad.muted ?? true,
      starts_at: now,
      ends_at: inThirtyDays,
      is_active: true,
    };
    if (!existing) {
      await prisma.ad.create({ data });
    } else {
      // Re-seeding refreshes URLs and playback settings for demo ads.
      await prisma.ad.update({ where: { id: existing.id }, data });
    }
  }

  // Ensure every root category has section visuals (configured per section).
  // Images are categorized by what they actually depict (verified visually):
  // each category draws banner/promo images only from its own list below, so
  // e.g. health photos never land on Grocery (the old flat pool assigned by
  // category index, which mismatched most categories).
  const sectionImagesByCategory: Record<string, { banner: string[]; promo: string[] }> = {
    grocery: {
      banner: [
        'https://images.unsplash.com/photo-1542838132-92c53300491e?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    electronics: {
      banner: [
        'https://images.unsplash.com/photo-1498049794561-7780e7231661?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1583394838336-acd977736f90?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    fashion: {
      banner: [
        'https://images.unsplash.com/photo-1445205170230-053b83016050?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    food: {
      banner: [
        'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1521305916504-4a1121188589?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    beauty: {
      banner: [
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1571781926291-c477ebfd024b?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1515377905703-c4788e51af15?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    health: {
      banner: [
        'https://images.unsplash.com/photo-1505751172876-fa1923c5c528?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?w=1200&q=72&auto=format&fit=crop',
        'https://images.unsplash.com/photo-1631549916768-4119b2e5f926?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    home: {
      banner: [
        'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1556911220-bff31c812dba?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    stationery: {
      banner: [
        'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1517842645767-c639042777db?w=1200&q=72&auto=format&fit=crop',
      ],
    },
    services: {
      banner: [
        'https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=1400&q=72&auto=format&fit=crop',
      ],
      promo: [
        'https://images.unsplash.com/photo-1621905251189-08b45d6a269e?w=1200&q=72&auto=format&fit=crop',
      ],
    },
  };
  const sectionImagesFor = (key: string) =>
    sectionImagesByCategory[key === 'stationary' ? 'stationery' : key] ??
    sectionImagesByCategory.grocery;
  const explicitSectionAds: any[] = [
    {
      title: 'Grocery section banner',
      media_urls: [
        'https://images.unsplash.com/photo-1542838132-92c53300491e?w=1400&q=72&auto=format&fit=crop',
      ],
      category: 'Grocery',
      placement: 'section_banner',
      sort_order: 10,
    },
    {
      title: 'Grocery promo deals',
      media_urls: [
        'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Grocery',
      placement: 'section_promo',
      sort_order: 11,
    },
    {
      title: 'Grocery promo fresh picks',
      media_urls: [
        'https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Grocery',
      placement: 'section_promo',
      sort_order: 12,
    },
    {
      title: 'Electronics section banner',
      media_urls: [
        'https://images.unsplash.com/photo-1498049794561-7780e7231661?w=1400&q=72&auto=format&fit=crop',
      ],
      category: 'Electronics',
      placement: 'section_banner',
      sort_order: 20,
    },
    {
      title: 'Electronics promo gadgets',
      media_urls: [
        'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Electronics',
      placement: 'section_promo',
      sort_order: 21,
    },
    {
      title: 'Electronics promo accessories',
      media_urls: [
        'https://images.unsplash.com/photo-1583394838336-acd977736f90?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Electronics',
      placement: 'section_promo',
      sort_order: 22,
    },
    {
      title: 'Fashion section banner',
      media_urls: [
        'https://images.unsplash.com/photo-1445205170230-053b83016050?w=1400&q=72&auto=format&fit=crop',
      ],
      category: 'Fashion',
      placement: 'section_banner',
      sort_order: 30,
    },
    {
      title: 'Fashion promo styles',
      media_urls: [
        'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Fashion',
      placement: 'section_promo',
      sort_order: 31,
    },
    {
      title: 'Fashion promo trends',
      media_urls: [
        'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Fashion',
      placement: 'section_promo',
      sort_order: 32,
    },
    {
      title: 'Fashion promo looks',
      media_urls: [
        'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Fashion',
      placement: 'section_promo',
      sort_order: 33,
    },
    {
      title: 'Food section banner',
      media_urls: [
        'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1400&q=72&auto=format&fit=crop',
      ],
      category: 'Food',
      placement: 'section_banner',
      sort_order: 40,
    },
    {
      title: 'Food promo treats',
      media_urls: [
        'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Food',
      placement: 'section_promo',
      sort_order: 41,
    },
    {
      title: 'Food promo bites',
      media_urls: [
        'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Food',
      placement: 'section_promo',
      sort_order: 42,
    },
    {
      title: 'Food promo cravings',
      media_urls: [
        'https://images.unsplash.com/photo-1521305916504-4a1121188589?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Food',
      placement: 'section_promo',
      sort_order: 43,
    },
    {
      title: 'Beauty section banner',
      media_urls: [
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=1400&q=72&auto=format&fit=crop',
      ],
      category: 'Beauty',
      placement: 'section_banner',
      sort_order: 50,
    },
    {
      title: 'Beauty promo picks',
      media_urls: [
        'https://images.unsplash.com/photo-1571781926291-c477ebfd024b?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Beauty',
      placement: 'section_promo',
      sort_order: 51,
    },
    {
      title: 'Health section banner',
      media_urls: [
        'https://images.unsplash.com/photo-1505751172876-fa1923c5c528?w=1400&q=72&auto=format&fit=crop',
      ],
      category: 'Health',
      placement: 'section_banner',
      sort_order: 60,
    },
    {
      title: 'Health promo wellness',
      media_urls: [
        'https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Health',
      placement: 'section_promo',
      sort_order: 61,
    },
    {
      title: 'Health promo care',
      media_urls: [
        'https://images.unsplash.com/photo-1631549916768-4119b2e5f926?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Health',
      placement: 'section_promo',
      sort_order: 62,
    },
    {
      title: 'Health promo essentials',
      media_urls: [
        'https://images.unsplash.com/photo-1505751172876-fa1923c5c528?w=1200&q=72&auto=format&fit=crop',
      ],
      category: 'Health',
      placement: 'section_promo',
      sort_order: 63,
    },
  ];
  // Crafted Grocery hero banner: uploaded to the S3-compatible public bucket
  // (Supabase Storage) by `npm run sync:public-assets`. The DB stores the
  // absolute object URL when STORAGE_S3_PUBLIC_BASE_URL is configured, and the
  // local served path otherwise for development.
  const groceryBannerUrl =
    publicAssetUrl('public/assets/grocery-demo-banner.svg') ??
    '/public/assets/grocery-demo-banner.svg';
  const explicitBannerTitles = new Set(explicitSectionAds.map((a: any) => a.title));
  for (const ad of explicitSectionAds) {
    const existing = await prisma.ad.findFirst({
      where: { title: ad.title, marketplace_id: null },
      select: { id: true },
    });
    const isGroceryBanner = ad.title === 'Grocery section banner';
    const data = {
      marketplace_id: null,
      title: ad.title,
      // Grocery: crafted SVG is the banner *poster* (background); the ad's
      // media stays the grocery photo so the 1st carousel slide doesn't play
      // the wide SVG cropped into a 16:9 card.
      media_urls: ad.media_urls,
      media_type: AdMediaType.image,
      poster_url: isGroceryBanner ? groceryBannerUrl : null,
      thumbnail_urls: [],
      video_orientation: null,
      link_url: null,
      category: ad.category,
      placement: ad.placement,
      sort_order: ad.sort_order,
      duration_ms: null,
      pausable: true,
      auto_play: true,
      show_sound_control: false,
      muted: true,
      starts_at: now,
      ends_at: inThirtyDays,
      is_active: true,
    };
    if (!existing) await prisma.ad.create({ data });
    else await prisma.ad.update({ where: { id: existing.id }, data });
  }

  const noPromoCards = new Set(['electronics', 'food', 'beauty', 'services']);
  const noSecondBannerCarousel = new Set(['home', 'stationary', 'stationery']);
  const rootCategories = await prisma.category.findMany({
    where: { parent_id: null },
    select: { name: true },
  });
  for (let i = 0; i < rootCategories.length; i++) {
    const name = rootCategories[i].name;
    const key = name.toLowerCase().trim();
    const catImages = sectionImagesFor(key);
    const bannerCycle = [...catImages.banner, ...catImages.promo];
    const promoCycle = catImages.promo.length ? catImages.promo : catImages.banner;

    const bannerTitles = [`${name} section banner`, `${name} section banner 2`];
    for (let b = 0; b < bannerTitles.length; b++) {
      const bannerTitle = bannerTitles[b];
      // Explicit ads above own these titles (correct per-category images);
      // don't overwrite them with the index-based pool below.
      if (explicitBannerTitles.has(bannerTitle)) continue;
      const existingBanner = await prisma.ad.findFirst({
        where: { title: bannerTitle, marketplace_id: null },
        select: { id: true },
      });
      const bannerData = {
        marketplace_id: null,
        title: bannerTitle,
        media_urls: [bannerCycle[b % bannerCycle.length]],
        media_type: AdMediaType.image,
        poster_url: null,
        thumbnail_urls: [],
        video_orientation: null,
        link_url: null,
        category: name,
        placement: 'section_banner',
        sort_order: 100 + i * 2 + b,
        duration_ms: null,
        pausable: true,
        auto_play: true,
        show_sound_control: false,
        muted: true,
        starts_at: now,
        ends_at: inThirtyDays,
        is_active: true,
      };
      if (!existingBanner) await prisma.ad.create({ data: bannerData });
      else await prisma.ad.update({ where: { id: existingBanner.id }, data: bannerData });
    }

    // 2nd banner carousel (section_promo) - keep multiple images/cards
    const promoCount = 4;
    for (let p = 0; p < promoCount; p++) {
      const promoTitle = `${name} promo carousel ${p + 1}`;
      const existingPromo = await prisma.ad.findFirst({
        where: { title: promoTitle, marketplace_id: null },
        select: { id: true },
      });
      const promoData = {
        marketplace_id: null,
        title: promoTitle,
        media_urls: [promoCycle[p % promoCycle.length]],
        media_type: AdMediaType.image,
        poster_url: null,
        thumbnail_urls: [],
        video_orientation: null,
        link_url: null,
        category: name,
        placement: 'section_promo',
        sort_order: 120 + i * 10 + p,
        duration_ms: null,
        pausable: true,
        auto_play: true,
        show_sound_control: false,
        muted: true,
        starts_at: now,
        ends_at: inThirtyDays,
        is_active: !noSecondBannerCarousel.has(key),
      };
      if (!existingPromo) await prisma.ad.create({ data: promoData });
      else await prisma.ad.update({ where: { id: existingPromo.id }, data: promoData });
    }

    // Promo cards row (promo_cards) - keep multiple images/cards
    const cardCount = 4;
    for (let p = 0; p < cardCount; p++) {
      const cardTitle = `${name} promo card ${p + 1}`;
      const existingCard = await prisma.ad.findFirst({
        where: { title: cardTitle, marketplace_id: null },
        select: { id: true },
      });
      const cardData = {
        marketplace_id: null,
        title: cardTitle,
        media_urls: [promoCycle[(p + 1) % promoCycle.length]],
        media_type: AdMediaType.image,
        poster_url: null,
        thumbnail_urls: [],
        video_orientation: null,
        link_url: null,
        category: name,
        placement: 'promo_cards',
        sort_order: 160 + i * 10 + p,
        duration_ms: null,
        pausable: true,
        auto_play: true,
        show_sound_control: false,
        muted: true,
        starts_at: now,
        ends_at: inThirtyDays,
        is_active: !noPromoCards.has(key),
      };
      if (!existingCard) await prisma.ad.create({ data: cardData });
      else await prisma.ad.update({ where: { id: existingCard.id }, data: cardData });
    }
  }

  // Seed section slot config (admin-configurable): every block of the
  // category-section screen gets a slot row per category, with the current
  // defaults/titles baked in. Subcategory grouped rails get one slot per
  // subcategory (`sub:<subcategory id>`).
  const sectionSlotModel = (prisma as any).sectionSlot;
  if (sectionSlotModel?.upsert) {
    const profileOf = (categoryName: string) => {
      const n = categoryName.toLowerCase();
      if (
        /(grocery|supermall|mart|daily|vegetable|fruit|kirana|food|snack|breakfast|dairy|bakery)/.test(
          n,
        )
      )
        return 'value';
      if (/(electronics|mobile|appliance|gadget|computer|laptop)/.test(n)) return 'tech';
      if (/(beauty|health|wellness|personal care|pharmacy|skin|makeup|fragrance)/.test(n))
        return 'care';
      if (/(home|furniture|decor|kitchen|living|garden)/.test(n)) return 'home';
      if (/(fashion|clothing|apparel|jewel|wear|footwear)/.test(n)) return 'style';
      return 'general';
    };
    const copyFor = (profile: string, categoryName: string) => {
      switch (profile) {
        case 'value':
          return {
            deals: "Deals you can't miss",
            savings: 'Power up your savings',
            recommended: `Popular in ${categoryName}`,
          };
        case 'tech':
          return {
            deals: 'Top deals on gadgets',
            savings: 'Best value picks',
            recommended: `Popular in ${categoryName}`,
          };
        case 'care':
          return {
            deals: 'Special offers',
            savings: '',
            recommended: `Recommended in ${categoryName}`,
          };
        case 'home':
          return {
            deals: 'Special offers',
            savings: '',
            recommended: 'Popular picks for your home',
          };
        case 'style':
          return {
            deals: 'Special offers',
            savings: '',
            recommended: `Trending in ${categoryName}`,
          };
        default:
          return {
            deals: 'Special offers',
            savings: 'Best value picks',
            recommended: `Popular in ${categoryName}`,
          };
      }
    };
    for (const cat of rootCategories) {
      const name = cat.name;
      const key = name.toLowerCase().trim();
      const copy = copyFor(profileOf(name), name);
      const slots: Array<{
        slot: string;
        enabled: boolean;
        sort_order: number;
        title: string | null;
      }> = [
        { slot: 'top_banner', enabled: true, sort_order: 1, title: null },
        { slot: 'banner_overlay', enabled: true, sort_order: 2, title: null },
        {
          slot: 'promo_carousel',
          enabled: !noSecondBannerCarousel.has(key),
          sort_order: 3,
          title: null,
        },
        { slot: 'promo_cards', enabled: !noPromoCards.has(key), sort_order: 4, title: null },
        { slot: 'shop_by_category', enabled: true, sort_order: 5, title: 'Shop by category' },
        { slot: 'deals', enabled: true, sort_order: 6, title: copy.deals },
        { slot: 'top_picks', enabled: true, sort_order: 7, title: 'Top picks for you' },
        {
          slot: 'savings',
          enabled: copy.savings !== '',
          sort_order: 8,
          title: copy.savings || null,
        },
        { slot: 'recommended', enabled: true, sort_order: 9, title: copy.recommended },
        {
          slot: 'top_stores',
          enabled: true,
          sort_order: 10,
          title: `Top ${name.toLowerCase()} stores`,
        },
        {
          slot: 'popular_products',
          enabled: true,
          sort_order: 11,
          title: `Popular ${name.toLowerCase()} products`,
        },
        { slot: 'subcategory_grouped_rails', enabled: true, sort_order: 12, title: null },
        { slot: 'trending', enabled: true, sort_order: 13, title: `🔥 Trending in ${name}` },
        {
          slot: 'nearby_stores',
          enabled: true,
          sort_order: 14,
          title: `📍 Nearby ${name.toLowerCase()} stores`,
        },
        {
          slot: 'nearby_products',
          enabled: true,
          sort_order: 15,
          title: `🛍️ Nearby ${name.toLowerCase()} products`,
        },
        { slot: 'all_stores_grid', enabled: true, sort_order: 16, title: `All ${name} stores` },
      ];
      const parentDef = CATEGORIES.find((c) => c.name.toLowerCase() === key);
      (parentDef?.children ?? []).forEach((child, ci) => {
        const childId = categoryIds.get(child.slug);
        if (childId) {
          slots.push({ slot: `sub:${childId}`, enabled: true, sort_order: 50 + ci, title: null });
        }
      });
      for (const s of slots) {
        await sectionSlotModel.upsert({
          where: { category_slot: { category: name, slot: s.slot } },
          update: { enabled: s.enabled, sort_order: s.sort_order, title: s.title },
          create: {
            category: name,
            slot: s.slot,
            enabled: s.enabled,
            sort_order: s.sort_order,
            title: s.title,
          },
        });
      }
      // Drop `sub:<id>` slots whose subcategory no longer exists (renamed,
      // split or deleted categories), otherwise old chips linger in the UI.
      const validSubSlots = new Set(
        (parentDef?.children ?? [])
          .map((child) => categoryIds.get(child.slug))
          .filter((id): id is string => !!id)
          .map((id) => `sub:${id}`),
      );
      const staleSubSlots = await sectionSlotModel.findMany({
        where: { category: name, slot: { startsWith: 'sub:' } },
        select: { id: true, slot: true },
      });
      const staleIds = staleSubSlots
        .filter((row: { id: string; slot: string }) => !validSubSlots.has(row.slot))
        .map((row: { id: string; slot: string }) => row.id);
      if (staleIds.length) {
        await sectionSlotModel.deleteMany({ where: { id: { in: staleIds } } });
      }
    }
  } else {
    console.warn(
      'Skipping section slot seed: Prisma client has no SectionSlot model. Run prisma generate after migration.',
    );
  }

  // Seed feature-permission matrix defaults: enabled rows per template,
  // derived from each template preset's dimensions (admin-editable afterwards).
  const featurePermissionModel = (prisma as any).featurePermission;
  if (featurePermissionModel?.upsert) {
    const templatePresets: Record<
      string,
      {
        ownership: string;
        seller_model: string;
        business_model: string;
        customer_segment: string;
        transaction_model: string;
      }
    > = {
      brand_store: {
        ownership: 'brand',
        seller_model: 'single_vendor',
        business_model: 'brand',
        customer_segment: 'b2b2c',
        transaction_model: 'direct',
      },
      individual_store: {
        ownership: 'individual',
        seller_model: 'single_vendor',
        business_model: 'retailer',
        customer_segment: 'b2c',
        transaction_model: 'direct',
      },
      retail_store: {
        ownership: 'company',
        seller_model: 'single_vendor',
        business_model: 'retailer',
        customer_segment: 'b2c',
        transaction_model: 'direct',
      },
      manufacturer_store: {
        ownership: 'company',
        seller_model: 'single_vendor',
        business_model: 'manufacturer',
        customer_segment: 'b2b',
        transaction_model: 'bulk',
      },
      b2b_store: {
        ownership: 'company',
        seller_model: 'single_vendor',
        business_model: 'manufacturer',
        customer_segment: 'b2b',
        transaction_model: 'bulk',
      },
      b2c_store: {
        ownership: 'company',
        seller_model: 'single_vendor',
        business_model: 'brand',
        customer_segment: 'b2c',
        transaction_model: 'direct',
      },
      wholesaler_store: {
        ownership: 'company',
        seller_model: 'single_vendor',
        business_model: 'wholesaler',
        customer_segment: 'b2b',
        transaction_model: 'bulk',
      },
      distributor_store: {
        ownership: 'company',
        seller_model: 'single_vendor',
        business_model: 'distributor',
        customer_segment: 'b2b',
        transaction_model: 'bulk',
      },
      multi_vendor_marketplace: {
        ownership: 'company',
        seller_model: 'multi_vendor',
        business_model: 'trader',
        customer_segment: 'b2b2c',
        transaction_model: 'direct',
      },
      b2b_trading_marketplace: {
        ownership: 'company',
        seller_model: 'multi_vendor',
        business_model: 'trader',
        customer_segment: 'b2b',
        transaction_model: 'rfq',
      },
    };
    for (const [templateKey, preset] of Object.entries(templatePresets)) {
      const b2c = preset.customer_segment === 'b2c' || preset.customer_segment === 'b2b2c';
      const flags: Record<string, boolean> = {
        bulkPricing:
          ['wholesaler', 'distributor', 'manufacturer'].includes(preset.business_model) ||
          preset.transaction_model === 'bulk' ||
          preset.transaction_model === 'rfq',
        rfq: preset.transaction_model === 'rfq' || templateKey === 'b2b_trading_marketplace',
        commissions: preset.seller_model === 'multi_vendor',
        promotions: b2c,
        returns: b2c,
        creditLimits:
          preset.business_model === 'wholesaler' || preset.business_model === 'distributor',
        campaigns: preset.ownership === 'brand' || preset.business_model === 'brand',
        authorizedSellers: preset.ownership === 'brand',
        production: preset.business_model === 'manufacturer',
        dealerNetwork:
          preset.business_model === 'distributor' || preset.business_model === 'wholesaler',
        vendorOnboarding: preset.seller_model === 'multi_vendor',
      };
      for (const [featureKey, enabled] of Object.entries(flags)) {
        if (!enabled) continue;
        await featurePermissionModel.upsert({
          where: {
            template_key_feature_key: { template_key: templateKey, feature_key: featureKey },
          },
          update: { enabled: true },
          create: { template_key: templateKey, feature_key: featureKey, enabled: true },
        });
      }
    }
  }

  // Merged order-number format for the demo orders (mirrors
  // OrdersService.buildOrderNumber): [status][H][S][pay][method][seller tag]
  // -YYYYMMDD-<date-derived hex6>-<per-seller yearly sequence>.
  const seedOrderNumber = (f: {
    status: string;
    pay: string;
    method: string;
    tag: string;
    createdAt: Date;
    seq: number;
  }) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const datePart = `${f.createdAt.getFullYear()}${pad(f.createdAt.getMonth() + 1)}${pad(f.createdAt.getDate())}`;
    let hash = 5381;
    for (const ch of datePart) hash = ((hash << 5) + hash + ch.charCodeAt(0)) >>> 0;
    const hex6 = hash.toString(16).toUpperCase().padStart(8, '0').slice(-6);
    return `${f.status}HS${f.pay}${f.method}${f.tag}-${datePart}-${hex6}-${f.seq}`;
  };

  const buyerId = users.get('buyer@dukaanhub.local');
  if (!buyerId) throw new Error('Missing demo buyer');

  const kirana = marketplaces.get('sharma-kirana');
  const bakery = marketplaces.get('freshbake');
  const riceId = products.get('sharma-kirana:Basmati Rice 5kg');
  const cakeId = products.get('freshbake:Chocolate Cake 1kg');

  if (kirana && riceId) {
    const existing =
      (await prisma.order.findUnique({ where: { order_number: 'DH-2026-0001' } })) ??
      (await prisma.order.findFirst({
        where: { marketplace_id: kirana.id, buyer_id: buyerId, total: 422 },
      }));
    const kiranaCreatedAt = existing?.created_at ?? new Date(2026, 11, 13, 10, 0, 0);
    const kiranaYear = new Date(kiranaCreatedAt).getFullYear();
    const kiranaCount = await prisma.order.count({
      where: {
        marketplace_id: kirana.id,
        created_at: {
          gte: new Date(kiranaYear, 0, 1),
          lt: new Date(kiranaYear + 1, 0, 1),
          lte: new Date(kiranaCreatedAt),
        },
      },
    });
    const kiranaNumber = seedOrderNumber({
      status: 'D',
      pay: 'P',
      method: 'I',
      tag: 'SKS',
      createdAt: new Date(kiranaCreatedAt),
      seq: existing ? Math.max(1, kiranaCount) : kiranaCount + 1,
    });
    let kiranaOrderId = existing?.id as string | undefined;
    if (existing) {
      if (existing.order_number !== kiranaNumber) {
        await prisma.order.update({
          where: { id: existing.id },
          data: { order_number: kiranaNumber },
        });
      }
    } else {
      const createdKirana = await prisma.order.create({
        data: {
          order_number: kiranaNumber,
          created_at: kiranaCreatedAt,
          buyer_id: buyerId,
          marketplace_id: kirana.id,
          subtotal: 420,
          discount: 0,
          delivery_fee: 0,
          handling_fee: 2,
          tip_amount: 0,
          donation_amount: 0,
          total: 422,
          payment_mode: PaymentMode.internal,
          payment_status: PaymentStatus.paid,
          status: OrderStatus.delivered,
          payment_reference: 'PAY-SEED-0001',
          delivery_address: {
            label: 'Home',
            line1: '221B Baker Street',
            city: 'Noida',
            state: 'Uttar Pradesh',
            pincode: '201301',
            phone: '9812345678',
          },
          items: {
            create: [
              {
                product_id: riceId,
                name: 'Basmati Rice 5kg',
                price: 420,
                quantity: 1,
                subtotal: 420,
              },
            ],
          },
          payments: {
            create: [
              {
                provider: PaymentProvider.mock,
                reference: 'PAY-SEED-0001',
                amount: 422,
                currency: 'INR',
                status: PaymentStatus.paid,
              },
            ],
          },
        },
      });
      kiranaOrderId = createdKirana.id;
    }

    // Delivery promise + actor-attributed history for the demo order
    // (Basmati Rice listing ETA is 90 min; delivered 75 min after placing).
    if (kiranaOrderId) {
      const promisedKirana = new Date(new Date(kiranaCreatedAt).getTime() + 90 * 60_000);
      const deliveredKirana = new Date(new Date(kiranaCreatedAt).getTime() + 75 * 60_000);
      await prisma.order.update({
        where: { id: kiranaOrderId },
        data: { promised_by_at: promisedKirana, delivered_at: deliveredKirana },
      });
      const historyModel = (prisma as any).orderStatusHistory;
      if (
        historyModel?.count &&
        (await historyModel.count({ where: { order_id: kiranaOrderId } })) === 0
      ) {
        const ownerName =
          (await prisma.user.findUnique({ where: { id: kirana.ownerId }, select: { name: true } }))
            ?.name ?? null;
        const base = new Date(kiranaCreatedAt).getTime();
        const at = (mins: number) => new Date(base + mins * 60_000);
        await historyModel.createMany({
          data: [
            {
              order_id: kiranaOrderId,
              status: 'pending',
              payment_status: 'pending',
              actor_id: buyerId,
              actor_role: 'buyer',
              actor_name: 'Demo Buyer',
              note: 'Order placed',
              created_at: at(0),
            },
            {
              order_id: kiranaOrderId,
              status: 'confirmed',
              payment_status: 'paid',
              actor_id: kirana.ownerId,
              actor_role: 'seller',
              actor_name: ownerName,
              note: 'Payment confirmed (mock)',
              created_at: at(4),
            },
            {
              order_id: kiranaOrderId,
              status: 'processing',
              payment_status: 'paid',
              actor_id: kirana.ownerId,
              actor_role: 'seller',
              actor_name: ownerName,
              note: 'Order marked processing',
              created_at: at(15),
            },
            {
              order_id: kiranaOrderId,
              status: 'shipped',
              payment_status: 'paid',
              actor_id: kirana.ownerId,
              actor_role: 'seller',
              actor_name: ownerName,
              note: 'Order marked shipped',
              created_at: at(40),
            },
            {
              order_id: kiranaOrderId,
              status: 'out_for_delivery',
              payment_status: 'paid',
              actor_id: kirana.ownerId,
              actor_role: 'seller',
              actor_name: ownerName,
              note: 'Out for delivery',
              created_at: at(65),
            },
            {
              order_id: kiranaOrderId,
              status: 'delivered',
              payment_status: 'paid',
              actor_id: kirana.ownerId,
              actor_role: 'seller',
              actor_name: ownerName,
              note: 'Order marked delivered',
              created_at: at(75),
            },
          ],
        });
      }
    }
  }

  if (bakery && cakeId) {
    const existing =
      (await prisma.order.findUnique({ where: { order_number: 'DH-2026-0002' } })) ??
      (await prisma.order.findFirst({
        where: { marketplace_id: bakery.id, buyer_id: buyerId, total: 652 },
      }));
    const bakeryCreatedAt = existing?.created_at ?? new Date(2026, 11, 13, 11, 0, 0);
    const bakeryYear = new Date(bakeryCreatedAt).getFullYear();
    const bakeryCount = await prisma.order.count({
      where: {
        marketplace_id: bakery.id,
        created_at: {
          gte: new Date(bakeryYear, 0, 1),
          lt: new Date(bakeryYear + 1, 0, 1),
          lte: new Date(bakeryCreatedAt),
        },
      },
    });
    const bakeryNumber = seedOrderNumber({
      status: 'C',
      pay: 'U',
      method: 'Q',
      tag: 'FB',
      createdAt: new Date(bakeryCreatedAt),
      seq: existing ? Math.max(1, bakeryCount) : bakeryCount + 1,
    });
    let bakeryOrderId = existing?.id as string | undefined;
    if (existing) {
      if (existing.order_number !== bakeryNumber) {
        await prisma.order.update({
          where: { id: existing.id },
          data: { order_number: bakeryNumber },
        });
      }
    } else {
      const createdBakery = await prisma.order.create({
        data: {
          order_number: bakeryNumber,
          created_at: bakeryCreatedAt,
          buyer_id: buyerId,
          marketplace_id: bakery.id,
          subtotal: 650,
          discount: 0,
          delivery_fee: 0,
          handling_fee: 2,
          tip_amount: 0,
          donation_amount: 0,
          total: 652,
          payment_mode: PaymentMode.external,
          payment_status: PaymentStatus.pending,
          status: OrderStatus.confirmed,
          delivery_address: {
            label: 'Home',
            line1: '221B Baker Street',
            city: 'Noida',
            state: 'Uttar Pradesh',
            pincode: '201301',
            phone: '9812345678',
          },
          items: {
            create: [
              {
                product_id: cakeId,
                name: 'Chocolate Cake 1kg',
                price: 650,
                quantity: 1,
                subtotal: 650,
              },
            ],
          },
        },
      });
      bakeryOrderId = createdBakery.id;
    }

    // Delivery promise + history (FreshBake store ETA is 60 min).
    if (bakeryOrderId) {
      const promisedBakery = new Date(new Date(bakeryCreatedAt).getTime() + 60 * 60_000);
      await prisma.order.update({
        where: { id: bakeryOrderId },
        data: { promised_by_at: promisedBakery },
      });
      const historyModel = (prisma as any).orderStatusHistory;
      if (
        historyModel?.count &&
        (await historyModel.count({ where: { order_id: bakeryOrderId } })) === 0
      ) {
        const ownerName =
          (await prisma.user.findUnique({ where: { id: bakery.ownerId }, select: { name: true } }))
            ?.name ?? null;
        const base = new Date(bakeryCreatedAt).getTime();
        const at = (mins: number) => new Date(base + mins * 60_000);
        await historyModel.createMany({
          data: [
            {
              order_id: bakeryOrderId,
              status: 'pending',
              payment_status: 'pending',
              actor_id: buyerId,
              actor_role: 'buyer',
              actor_name: 'Demo Buyer',
              note: 'Order placed',
              created_at: at(0),
            },
            {
              order_id: bakeryOrderId,
              status: 'confirmed',
              payment_status: 'pending',
              actor_id: bakery.ownerId,
              actor_role: 'seller',
              actor_name: ownerName,
              note: 'Order marked confirmed',
              created_at: at(20),
            },
          ],
        });
      }
    }
  }

  // Demo pre-app splash ads (full-screen gate). Multiple ads per frequency; groups are frontend plan blocks.
  // Mix: local dev-storage uploaded assets + external CDN URLs (for CDN loading demo).
  const adminUser = await prisma.user.findFirst({
    where: { email: 'admin@dukaanhub.dev' },
    select: { id: true },
  });
  const sellerUser = await prisma.user.findFirst({
    where: { email: 'seller@dukaanhub.dev' },
    select: { id: true },
  });
  const buyerUser = await prisma.user.findFirst({
    where: { email: 'buyer@dukaanhub.dev' },
    select: { id: true },
  });
  const preAppAds = [
    // once-per-day (admin/system, local uploaded asset)
    {
      title: 'Welcome to DukaanHub',
      media_url: '/public/media/ads/welcome.jpg',
      media_type: 'image',
      sponsor_name: 'DukaanHub (Admin local upload / once-per-day)',
      link_url: null,
      skip_after_ms: null,
      frequency: 'once-per-day',
      is_system: true,
      is_active: true,
      sort_order: 1,
      owner_user_id: adminUser?.id ?? null,
    },
    {
      title: 'Daily essentials reminder',
      media_url:
        'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'DukaanHub (CDN demo / once-per-day)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'once-per-day',
      is_system: true,
      is_active: true,
      sort_order: 2,
      owner_user_id: adminUser?.id ?? null,
    },
    // every-cold-start (seller local upload + CDN)
    {
      title: 'Fresh deals near you',
      media_url: '/public/media/ads/fresh-deals.jpg',
      media_type: 'image',
      sponsor_name: 'Seller (Local upload / every-cold-start)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'every-cold-start',
      is_system: false,
      is_active: true,
      sort_order: 3,
      owner_user_id: sellerUser?.id ?? null,
    },
    {
      title: 'Morning offers',
      media_url:
        'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'Seller (CDN demo / every-cold-start)',
      link_url: null,
      skip_after_ms: null,
      frequency: 'every-cold-start',
      is_system: false,
      is_active: true,
      sort_order: 4,
      owner_user_id: sellerUser?.id ?? null,
    },
    // once-per-session (buyer local upload + CDN gif)
    {
      title: 'Flash sale',
      media_url: '/public/media/ads/flash-sale.gif',
      media_type: 'gif',
      sponsor_name: 'Buyer (Local upload GIF / once-per-session)',
      link_url: null,
      skip_after_ms: null,
      frequency: 'once-per-session',
      is_system: false,
      is_active: true,
      sort_order: 5,
      owner_user_id: buyerUser?.id ?? null,
    },
    {
      title: 'Session special',
      media_url:
        'https://images.unsplash.com/photo-1528698827591-e19ccd7bc23d?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'Buyer (CDN demo / once-per-session)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'once-per-session',
      is_system: false,
      is_active: true,
      sort_order: 6,
      owner_user_id: buyerUser?.id ?? null,
    },
    // once-per-install (seller local video + admin local image)
    {
      title: 'Video ad (skippable)',
      media_url: '/public/media/ads/flower.mp4',
      media_type: 'video',
      sponsor_name: 'Seller (Local upload video / once-per-install)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: 3000,
      frequency: 'once-per-install',
      is_system: false,
      is_active: true,
      sort_order: 7,
      owner_user_id: sellerUser?.id ?? null,
    },
    {
      title: 'Install welcome offer',
      media_url: '/public/media/ads/install-welcome.jpg',
      media_type: 'image',
      sponsor_name: 'Admin (Local upload / once-per-install)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'once-per-install',
      is_system: false,
      is_active: true,
      sort_order: 8,
      owner_user_id: adminUser?.id ?? null,
    },
    // on-resume (CDN video + local image)
    {
      title: 'Video ad (no skip)',
      media_url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
      media_type: 'video',
      sponsor_name: 'Partner (CDN video demo / on-resume)',
      link_url: null,
      skip_after_ms: null,
      frequency: 'on-resume',
      is_system: false,
      is_active: true,
      sort_order: 9,
      owner_user_id: sellerUser?.id ?? null,
    },
    {
      title: 'Welcome back deal',
      media_url: '/public/media/ads/welcome-back.jpg',
      media_type: 'image',
      sponsor_name: 'Buyer (Local upload / on-resume)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'on-resume',
      is_system: false,
      is_active: true,
      sort_order: 10,
      owner_user_id: buyerUser?.id ?? null,
    },
    // Original CDN URLs preserved (for CDN-loading demo/reference)
    {
      title: 'Welcome to DukaanHub (CDN original)',
      media_url:
        'https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'DukaanHub (CDN original / once-per-day)',
      link_url: null,
      skip_after_ms: null,
      frequency: 'once-per-day',
      is_system: true,
      is_active: true,
      sort_order: 11,
      owner_user_id: adminUser?.id ?? null,
    },
    {
      title: 'Fresh deals near you (CDN original)',
      media_url:
        'https://images.unsplash.com/photo-1472851294608-062f824d29cc?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'Seller (CDN original / every-cold-start)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'every-cold-start',
      is_system: false,
      is_active: true,
      sort_order: 12,
      owner_user_id: sellerUser?.id ?? null,
    },
    {
      title: 'Flash sale (CDN original)',
      media_url: 'https://media1.tenor.com/m/2roX3uxz_68AAAAC/cat-space.gif',
      media_type: 'gif',
      sponsor_name: 'Buyer (CDN original GIF / once-per-session)',
      link_url: null,
      skip_after_ms: null,
      frequency: 'once-per-session',
      is_system: false,
      is_active: true,
      sort_order: 13,
      owner_user_id: buyerUser?.id ?? null,
    },
    {
      title: 'Video ad (skippable, CDN original)',
      media_url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
      media_type: 'video',
      sponsor_name: 'Seller (CDN original video / once-per-install)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: 3000,
      frequency: 'once-per-install',
      is_system: false,
      is_active: true,
      sort_order: 14,
      owner_user_id: sellerUser?.id ?? null,
    },
    {
      title: 'Install welcome offer (CDN original)',
      media_url:
        'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'Admin (CDN original / once-per-install)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'once-per-install',
      is_system: false,
      is_active: true,
      sort_order: 15,
      owner_user_id: adminUser?.id ?? null,
    },
    {
      title: 'Welcome back deal (CDN original)',
      media_url:
        'https://images.unsplash.com/photo-1607083206968-13611e3d76db?auto=format&fit=crop&w=1200&q=80',
      media_type: 'image',
      sponsor_name: 'Buyer (CDN original / on-resume)',
      link_url: 'https://dukaanhub-web.vercel.app',
      skip_after_ms: null,
      frequency: 'on-resume',
      is_system: false,
      is_active: true,
      sort_order: 16,
      owner_user_id: buyerUser?.id ?? null,
    },
  ];

  for (const ad of preAppAds) {
    const existing = await prisma.preAppAd.findFirst({ where: { title: ad.title } });
    if (!existing) {
      await prisma.preAppAd.create({ data: ad });
    } else {
      await prisma.preAppAd.update({ where: { id: existing.id }, data: ad });
    }
  }

  // Default ad packages (admin can edit in UI)
  const adPackages = [
    {
      name: 'Pre-app Splash Basic (7 days)',
      placement: 'pre_app_splash',
      price_cents: 49900,
      currency: 'INR',
      duration_days: 7,
      frequency: 'every-cold-start',
      media_type: 'any',
      is_active: true,
    },
    {
      name: 'Pre-app Splash Pro (30 days)',
      placement: 'pre_app_splash',
      price_cents: 149900,
      currency: 'INR',
      duration_days: 30,
      frequency: 'every-cold-start',
      media_type: 'any',
      is_active: true,
    },
    {
      name: 'Startup Story (7 days)',
      placement: 'startup_story',
      price_cents: 29900,
      currency: 'INR',
      duration_days: 7,
      frequency: 'every-cold-start',
      media_type: 'any',
      is_active: true,
    },
  ];
  for (const pkg of adPackages) {
    const existing = await (prisma as any).adPackage.findFirst({ where: { name: pkg.name } });
    if (!existing) await (prisma as any).adPackage.create({ data: pkg });
    else await (prisma as any).adPackage.update({ where: { id: existing.id }, data: pkg });
  }

  // Upsert app setting configs (DB-backed source of truth)
  const fs = await import('node:fs');
  const path = await import('node:path');
  const defaultSplashAdsConfig = JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), 'src/settings/default-splash-ads-config.json'),
      'utf8',
    ),
  );
  const defaultFestivalConfig = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'src/settings/default-festival-config.json'), 'utf8'),
  );
  for (const [key, value] of Object.entries({
    splash_ads_config: JSON.stringify(defaultSplashAdsConfig),
    festival_config: JSON.stringify(defaultFestivalConfig),
  })) {
    await prisma.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }

  // Payment/legal defaults — create-only so Admin edits are never overwritten on re-seed.
  // Dummy legal/support values are placeholders: replace them in Admin → Settings.
  for (const [key, value] of Object.entries({
    platform_commission_percent: '10',
    commission_gst_percent: '18',
    razorpay_route_enabled: 'true',
    default_payment_gateway: 'razorpay',
    refund_timeline_business_days: '5-7 business days',
    support_email: 'support@dukaanhub.example',
    legal_entity_name: '[Legal entity name — set in Admin → Settings]',
    legal_trading_name: 'DukaanHub',
  })) {
    await prisma.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: {},
    });
  }

  console.log('Seed complete.');
  console.log('Demo accounts (password: Password123!):');
  for (const user of USERS) console.log(`  ${user.role.padEnd(6)} ${user.email}`);
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end().catch(() => undefined);
  });
