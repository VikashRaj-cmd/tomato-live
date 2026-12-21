import bcrypt from 'bcryptjs';
import { PrismaClient, Role } from '@prisma/client';

const prisma = new PrismaClient();

const users = [
  { name: 'Tomato Admin', email: 'admin@tomato.local', password: 'admin123', role: Role.ADMIN },
  { name: 'Demo Customer', email: 'customer@tomato.local', password: 'customer123', role: Role.CUSTOMER },
  { name: 'Demo Restaurant', email: 'restaurant@tomato.local', password: 'restaurant123', role: Role.RESTAURANT },
  { name: 'Demo Rider', email: 'rider@tomato.local', password: 'rider123', role: Role.RIDER },
];

const main = async () => {
  for (const item of users) {
    const passwordHash = await bcrypt.hash(item.password, 10);
    const user = await prisma.user.upsert({
      where: { email: item.email },
      update: { name: item.name, passwordHash, role: item.role, isActive: true },
      create: { name: item.name, email: item.email, passwordHash, role: item.role },
    });

    if (item.role === Role.RESTAURANT) {
      await prisma.restaurant.upsert({
        where: { userId: user.id },
        update: { name: 'Tomato Demo Restaurant', lat: 22.3072, lng: 73.1812 },
        create: { userId: user.id, name: 'Tomato Demo Restaurant', lat: 22.3072, lng: 73.1812 },
      });
    }

    if (item.role === Role.RIDER) {
      await prisma.rider.upsert({
        where: { userId: user.id },
        update: { capacity: 2, isActive: true },
        create: { userId: user.id, capacity: 2, isActive: true },
      });
    }
  }
};

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
