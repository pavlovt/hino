import { FileInterceptor } from '@nestjs/platform-express'
import { multerFiles } from '../nest/multer-files.js'

export const FileController = multerFiles(FileInterceptor)
