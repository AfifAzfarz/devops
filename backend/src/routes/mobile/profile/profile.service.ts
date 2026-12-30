
import prisma from "../../../config/database.js";
import { NotFoundError } from "../../../lib/errors.js";

const ProfileService = {
    getProfile: async (userId: number) => {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                name: true,
                email: true,
                employeeId: true,
                department: {
                    select: {
                        code: true,
                        name: true,

                    },
                },
                jobTitle: {
                    select: {
                        name: true,
                    }
                },
                directManager: {
                    select: {
                        name: true,
                        email: true,
                    }
                },
            },
        });

        if (!user) {
            throw new NotFoundError("User not found");
        }

        return user;
    },
};

export default ProfileService;