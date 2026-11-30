import * as bcrypt from 'bcrypt';
import * as dotenv from 'dotenv';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { validateEnvironment } from '../config/env.validation';
import { AppDataSource } from './datasource';
import { ACTIVITIES, ROLES, USERS } from './seed-data';

dotenv.config();

const env = validateEnvironment(process.env);

async function seed(dataSource: DataSource) {
  if (!env.ALLOW_SEED) {
    throw new Error(
      'Seeding is disabled. Set ALLOW_SEED=true and provide SEED_DEFAULT_PASSWORD to run this script.',
    );
  }

  const seedPassword = env.SEED_DEFAULT_PASSWORD;
  if (!seedPassword) {
    throw new Error(
      'SEED_DEFAULT_PASSWORD is required when seeding is enabled.',
    );
  }

  const roleRepo = dataSource.getRepository('roles');
  const userRepo = dataSource.getRepository('users');
  const activityRepo = dataSource.getRepository('activities');

  console.log('Seeding roles...');
  for (const role of ROLES) {
    const exists = await roleRepo.findOneBy({ id: role.id });
    if (!exists) {
      await roleRepo.save(roleRepo.create(role));
      console.log(`  + role: ${role.id}`);
    }
  }

  console.log('Seeding users...');
  for (const user of USERS) {
    const exists = await userRepo.findOneBy({ email: user.email });
    if (!exists) {
      const hashed = await bcrypt.hash(seedPassword, 10);
      const role = await roleRepo.findOneBy({ id: user.roleId });
      await userRepo.save(
        userRepo.create({
          email: user.email,
          password: hashed,
          firstName: user.firstName,
          lastName: user.lastName,
          role,
          extraPermissions: user.extraPermissions,
          deniedPermissions: user.deniedPermissions,
          active: user.active,
          niss: user.niss,
          entryYear: user.entryYear,
        }),
      );
      console.log(`  + user: ${user.email}`);
    }
  }

  console.log('Seeding activities...');
  for (const activity of ACTIVITIES) {
    const exists = await activityRepo.findOneBy({ title: activity.title });
    if (!exists) {
      await activityRepo.save(activityRepo.create(activity));
      console.log(`  + activity: ${activity.title}`);
    }
  }

  console.log('Seed complete.');
}

AppDataSource.initialize()
  .then(async (dataSource) => {
    await seed(dataSource);
    await dataSource.destroy();
    process.exit(0);
  })
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
