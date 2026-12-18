import { DataSource } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Category } from '../categories/entities/category.entity';
import { Department } from '../departments/entities/department.entity';

/**
 * Minimal database seed script.
 *
 * Run with `npm run db:seed` after migrations. It reuses the app's `DataSource`
 * and inserts baseline reference data idempotently — safe to re-run.
 */
export async function seed(dataSource: DataSource): Promise<void> {
  const categoryRepo = dataSource.getRepository(Category);
  const deptRepo = dataSource.getRepository(Department);

  // Baseline categories
  const categories = [
    { name: 'Hardware', code: 'HW', description: 'Physical hardware assets', defaultDepreciationRate: 20, defaultUsefulLifeMonths: 60 },
    { name: 'Software', code: 'SW', description: 'Software licenses and subscriptions', defaultDepreciationRate: 33, defaultUsefulLifeMonths: 36 },
    { name: 'Furniture', code: 'FN', description: 'Office furniture and fixtures', defaultDepreciationRate: 10, defaultUsefulLifeMonths: 120 },
    { name: 'Vehicles', code: 'VH', description: 'Company vehicles and transport', defaultDepreciationRate: 25, defaultUsefulLifeMonths: 48 },
    { name: 'Equipment', code: 'EQ', description: 'General equipment and machinery', defaultDepreciationRate: 15, defaultUsefulLifeMonths: 84 },
  ];

  for (const cat of categories) {
    const exists = await categoryRepo.findOne({ where: { code: cat.code } });
    if (!exists) {
      await categoryRepo.save(categoryRepo.create(cat));
      console.log(`  Seeded category: ${cat.name}`);
    }
  }

  // Baseline departments
  const departments = [
    { name: 'Information Technology', code: 'IT', description: 'IT department' },
    { name: 'Human Resources', code: 'HR', description: 'HR department' },
    { name: 'Finance', code: 'FIN', description: 'Finance department' },
    { name: 'Operations', code: 'OPS', description: 'Operations department' },
  ];

  for (const dept of departments) {
    const exists = await deptRepo.findOne({ where: { code: dept.code } });
    if (!exists) {
      await deptRepo.save(deptRepo.create(dept));
      console.log(`  Seeded department: ${dept.name}`);
    }
  }
}

if (require.main === module) {
  AppDataSource.initialize()
    .then(async (ds: DataSource) => {
      console.log('Running seed...');
      await seed(ds);
      await ds.destroy();
      console.log('Seed complete');
    })
    .catch((err: unknown) => {
      console.error('Seed failed', err);
      process.exit(1);
    });
}
