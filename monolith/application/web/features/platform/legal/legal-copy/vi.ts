import {
  LEGAL_CHALLENGE_PROVIDER,
  LEGAL_CDN_PROVIDER,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EMAIL_PROVIDER,
  LEGAL_ENTITY_CITY,
  LEGAL_ENTITY_COUNTRY,
  LEGAL_ENTITY_NAME,
  LEGAL_HOSTING_PROVIDER,
  LEGAL_HOSTING_REGION,
} from "../legal-shared";
import type { LegalCopy } from "../legal-types";

const ENTITY = `${LEGAL_ENTITY_NAME}, ${LEGAL_ENTITY_CITY}, ${LEGAL_ENTITY_COUNTRY}`;

const AGE =
  "The service is intended for users aged 16 and over. Sign-up asks you to confirm that you are 16 or older, and we do not create an account if you are not. We do not yet offer a way for a parent or guardian to consent for a younger learner, so accounts for under-16s are not created. We do not knowingly collect personal data from anyone younger. If you believe a child has an account, contact us and we will delete it.";

export const vi: LegalCopy = {
  privacy: {
    id: "privacy",
    title: "Chính sách quyền riêng tư",
    intro:
      "Chính sách này mô tả những gì MyTutorOS lưu khi bạn sử dụng dịch vụ, dữ liệu đó nằm ở đâu, chúng tôi giữ trong bao lâu và cách bạn lấy lại hoặc xóa dữ liệu. Chính sách áp dụng cho tài khoản, khóa học, hồ sơ học tập, tệp tải lên và gia sư. Chính sách không áp dụng cho các trang web chúng tôi liên kết tới.",
    sections: [
      {
        id: "who-we-are",
        title: "Chúng tôi là ai",
        paragraphs: [
          `MyTutorOS là dịch vụ. Pháp nhân vận hành dịch vụ và chịu trách nhiệm về dữ liệu cá nhân của bạn là ${ENTITY}. Hãy viết tới ${LEGAL_CONTACT_EMAIL} về bất kỳ nội dung nào trong chính sách này.`,
        ],
      },
      {
        id: "what-we-store",
        title: "Chúng tôi lưu gì",
        paragraphs: [
          "Chúng tôi lưu những gì dịch vụ cần để hoạt động. Bạn có thể xem hồ sơ của mình và xóa chúng tại Tài khoản và dữ liệu.",
        ],
        bullets: [
          "Tài khoản: tên hiển thị, địa chỉ email, hàm băm mật khẩu có muối, việc email của bạn đã được xác minh hay chưa và cookie phiên giúp bạn duy trì đăng nhập.",
          "Liên kết đăng nhập: nếu bạn dùng Google, mã định danh tài khoản Google và địa chỉ email bạn đã liên kết. Mã thông báo khôi phục và xác minh được lưu dưới dạng băm và sẽ hết hạn.",
          "Học tập: các khóa học bạn ghi danh, tiến độ bài học và bài kiểm tra, các lần thử, ghi chú bạn lưu và hồ sơ kế hoạch hoặc lịch bạn tạo.",
          "Sáng tạo: các khóa học, bài học, câu hỏi và hình ảnh bạn tạo, phiên bản của chúng và cài đặt chia sẻ bạn áp dụng.",
          "Tệp tải lên: tệp và hình ảnh bạn đính kèm, được lưu riêng tư trên máy chủ của chúng tôi. Tệp tải lên được quét phần mềm độc hại trước khi được phục vụ.",
          "Gia sư: các cuộc trò chuyện, tin nhắn và kết quả công cụ khi gia sư AI được bật, cùng các ghi chú bộ nhớ mà gia sư lưu về bạn để các câu trả lời sau có ngữ cảnh.",
          "Khóa nhà cung cấp: nếu bạn kết nối nhà cung cấp mô hình của riêng mình, khóa được mã hóa và chỉ hiển thị bốn ký tự cuối.",
          "Lời mời: địa chỉ email bạn mời, khóa học và không gian làm việc mà lời mời thuộc về, và việc lời mời đã được chấp nhận hay chưa.",
          "Vận hành: bộ đếm giới hạn tần suất, nhật ký yêu cầu và bảo mật, và hồ sơ kiểm toán không có nội dung như ai đã xóa khóa học và khi nào.",
        ],
      },
      {
        id: "sensitive-data",
        title: "Sensitive personal data",
        paragraphs: [
          "Some of what you write can be sensitive personal data under Vietnamese law, for example information about your health, your beliefs or your private life. Notes, the tutor's memory of you and messages you send to the AI tutor can hold this kind of data. You can delete notes and memory items at any time.",
        ],
      },
      {
        id: "where-it-lives",
        title: "Dữ liệu nằm ở đâu",
        paragraphs: [
          `Hồ sơ tài khoản, khóa học và học tập nằm trong cơ sở dữ liệu PostgreSQL trên máy chủ của chính chúng tôi, còn tệp tải lên và hình ảnh được tạo được lưu trên đĩa của chính máy chủ đó. Redis lưu các mã định danh ngắn hạn và bộ đếm giới hạn tần suất, không lưu nội dung của bạn. Dịch vụ chạy trên ${LEGAL_HOSTING_PROVIDER}, tại vùng ${LEGAL_HOSTING_REGION}.`,
          `Email giao dịch được gửi qua ${LEGAL_EMAIL_PROVIDER} (smtp-relay.brevo.com) với địa chỉ ${LEGAL_CONTACT_EMAIL}. ${LEGAL_CDN_PROVIDER} cung cấp DNS và định tuyến email, còn ${LEGAL_CHALLENGE_PROVIDER} cung cấp thử thách đăng ký. Some of our providers store or process data outside Viet Nam.`,
        ],
      },
      {
        id: "ai",
        title: "Gia sư AI",
        paragraphs: [
          "Gia sư AI và tác nhân bị tắt trong bản triển khai ra mắt. Khi chúng bị tắt, nội dung khóa học, ghi chú và tin nhắn của bạn không được gửi tới bất kỳ nhà cung cấp mô hình nào.",
          "Nếu chúng tôi bật gia sư, gia sư sẽ gửi nội dung cần thiết cho yêu cầu của bạn tới nhà cung cấp mô hình mà bạn hoặc nhà vận hành đã cấu hình, và gửi câu trả lời lại cho bạn. Chính sách này sẽ nêu tên nhà cung cấp đó trước khi bật. Nếu bạn lưu khóa nhà cung cấp của riêng mình, chúng tôi chỉ dùng khóa đó cho các yêu cầu của bạn tới nhà cung cấp đó; khóa được mã hóa khi lưu trữ và không thể đọc lại đầy đủ.",
          "Bạn có thể xem, sửa, xuất và xóa những gì gia sư ghi nhớ tại Tài khoản, Những gì tác nhân của bạn biết.",
        ],
      },
      {
        id: "why",
        title: "Vì sao chúng tôi xử lý dữ liệu",
        paragraphs: [
          "Chúng tôi xử lý dữ liệu cá nhân để tạo và bảo mật tài khoản của bạn, cung cấp các khóa học và lời mời bạn yêu cầu, duy trì độ tin cậy của dịch vụ, điều tra hành vi lạm dụng và tuân thủ nghĩa vụ pháp lý. Khi GDPR hoặc UK GDPR áp dụng, cơ sở của chúng tôi là thực hiện hợp đồng, lợi ích chính đáng của chúng tôi trong việc vận hành một dịch vụ an toàn, và sự đồng ý khi chúng tôi yêu cầu.",
        ],
      },
      {
        id: "sharing",
        title: "Ai khác thấy dữ liệu",
        paragraphs: [
          "Người bạn chia sẻ khóa học sẽ thấy khóa học đó, không thấy hồ sơ học tập cá nhân của bạn. Thành viên không gian làm việc thấy nội dung của không gian làm việc. Các nhà cung cấp dịch vụ của chúng tôi xử lý dữ liệu theo chỉ dẫn của chúng tôi: lưu trữ, email và thử thách đăng ký. Chúng tôi không bán dữ liệu cá nhân.",
          "Thử thách đăng ký sử dụng Cloudflare Turnstile khi được bật; Google nhận yêu cầu đăng nhập khi bạn chọn Tiếp tục với Google.",
        ],
      },
      {
        id: "retention",
        title: "Chúng tôi giữ dữ liệu bao lâu",
        paragraphs: [
          "Hồ sơ tài khoản, khóa học và học tập được giữ chừng nào tài khoản của bạn còn tồn tại. Bạn có thể tự xóa tài khoản bất cứ lúc nào.",
          "Khi bạn xóa tài khoản, trước tiên chúng tôi vô hiệu hóa tài khoản để không thể dùng lại, sau đó xóa các hồ sơ được liệt kê trong chính sách này: ghi danh, tiến độ, lần thử, ghi chú, lệnh học tập, kế hoạch, lịch, bộ nhớ và hồ sơ thành thạo, nhiệm vụ tác nhân và kết quả gói. Chúng tôi thu hồi phiên và mã thông báo danh tính và xóa vĩnh viễn các tệp riêng tư của bạn.",
          "Dòng tài khoản của bạn trở thành bản ghi đã vô hiệu hóa, không nhận dạng được, để hồ sơ tổ chức giữ được tham chiếu. Tiến độ của người học khác không bị xóa. Bản nháp bạn viết được làm trống; nếu bạn đã xuất bản một khóa học, phiên bản đã xuất bản giữ nguyên tổng kiểm tra và được chuyển sang đánh giá thủ công, các tệp giảng dạy còn cần thiết được cách ly.",
          "Sổ ghi xóa chỉ lưu mã định danh tài khoản của bạn, thời điểm xóa và dấu hoàn tất, và được giữ ít nhất 60 ngày. Bản sao lưu mã hóa được giữ 30 ngày, nên hồ sơ đã xóa sẽ biến mất khi bản sao lưu hết hạn. Tệp tải lên không bao giờ được đính kèm sẽ hết hạn trong 24 giờ. Nhật ký yêu cầu và bảo mật được giữ tối đa 30 ngày và không chứa nội dung.",
        ],
      },
      {
        id: "choices",
        title: "Lựa chọn và quyền của bạn",
        paragraphs: [
          "Tại Tài khoản và dữ liệu, bạn có thể tải xuống bản sao hồ sơ học tập cá nhân (xác nhận bằng mật khẩu hiện tại), xem những gì gia sư ghi nhớ và xóa tài khoản (xác nhận bằng mật khẩu và nhập DELETE).",
          `You have the right to access, correct, restrict or object to processing, and to withdraw consent for optional purposes. We will acknowledge each request within 2 working days. We will complete access and correction requests within 10 days, erasure requests within 20 days, and restriction, objection and withdrawal-of-consent requests within 15 days, counted from when we receive the request. Write to ${LEGAL_CONTACT_EMAIL} to use these rights.`,
          "You may also complain to A05, the Department of Cybersecurity and High-Tech Crime Prevention, Ministry of Public Security of Viet Nam.",
        ],
      },
      {
        id: "cookies",
        title: "Cookie",
        paragraphs: [
          "Chúng tôi đặt một cookie phiên để bạn duy trì đăng nhập. Cookie có thuộc tính HttpOnly và không thể đọc bằng script trang. Nếu thử thách đăng ký được bật, Cloudflare Turnstile có thể đặt cookie riêng để phân biệt người với bot. Chúng tôi không dùng cookie quảng cáo hoặc theo dõi xuyên trang.",
        ],
      },
      {
        id: "children",
        title: "Trẻ em và độ tuổi",
        paragraphs: [AGE],
      },
      {
        id: "breach",
        title: "Breach notice",
        paragraphs: [
          `If a breach of personal data could harm you, we will tell you without undue delay. The message will say when and how we found it, what kind of data was affected, what harm it could cause, what we have done and are doing, what you can do, and who to contact: ${LEGAL_CONTACT_EMAIL}.`,
          "We report a breach that may harm people to the authority, A05, within 72 hours of detection.",
        ],
      },
      {
        id: "changes",
        title: "Thay đổi chính sách này",
        paragraphs: [
          "Nếu chúng tôi thay đổi cách xử lý dữ liệu cá nhân, chúng tôi sẽ cập nhật trang này và, với các thay đổi quan trọng, thông báo cho bạn trong sản phẩm hoặc qua email trước khi thay đổi có hiệu lực.",
        ],
      },
    ],
  },
  terms: {
    id: "terms",
    title: "Điều khoản dịch vụ",
    intro:
      "Các điều khoản này là thỏa thuận giữa bạn và MyTutorOS về việc sử dụng dịch vụ được lưu trữ. Bằng việc tạo tài khoản, bạn chấp nhận các điều khoản này. Nếu bạn sử dụng dịch vụ cho một tổ chức, bạn xác nhận rằng bạn có thể chấp nhận chúng thay cho tổ chức đó.",
    sections: [
      {
        id: "agreement",
        title: "Thỏa thuận",
        paragraphs: [
          `Dịch vụ do ${ENTITY} vận hành. Các điều khoản này áp dụng cho dịch vụ được lưu trữ tại tên miền này, không áp dụng cho bất kỳ bản sao nào bạn tự chạy.`,
        ],
      },
      {
        id: "accounts",
        title: "Tài khoản",
        paragraphs: [
          "Cung cấp thông tin tài khoản chính xác và giữ mật khẩu của bạn bí mật.",
          AGE,
          "Bạn chịu trách nhiệm về hoạt động dưới tài khoản của mình. Hãy cho chúng tôi biết nếu bạn nghĩ người khác có quyền truy cập.",
        ],
      },
      {
        id: "acceptable-use",
        title: "Sử dụng được phép",
        paragraphs: [
          "Không tải lên nội dung trái pháp luật, không xâm phạm quyền của người khác, không cố gắng phá vỡ cách ly giữa các tổ chức, thăm dò tài khoản khác hoặc làm quá tải dịch vụ, và không dùng dịch vụ để gửi thư rác. Chúng tôi có thể tạm ngưng tài khoản gây rủi ro cho dịch vụ hoặc người khác.",
        ],
      },
      {
        id: "your-content",
        title: "Nội dung của bạn",
        paragraphs: [
          "Bạn giữ quyền sở hữu các khóa học, bài học và tệp bạn tạo. Bạn cấp cho chúng tôi giấy phép cần thiết để lưu trữ, sao lưu, quét và hiển thị nội dung đó cho những người bạn chia sẻ. Bạn chịu trách nhiệm về việc có quyền đối với những gì bạn tải lên.",
          "Nếu bạn xóa tài khoản, việc xử lý các khóa học bạn đã xuất bản được mô tả trong Chính sách quyền riêng tư: bản nháp được làm trống, phiên bản đã xuất bản giữ nguyên tổng kiểm tra và được chuyển sang đánh giá thủ công, tiến độ của người học khác không bị xóa.",
        ],
      },
      {
        id: "sharing",
        title: "Chia sẻ và lời mời",
        paragraphs: [
          "Chia sẻ một khóa học cho phép những người bạn mời truy cập khóa học đó, không phải hồ sơ học tập cá nhân của bạn. Lời mời chỉ dùng một lần và sẽ hết hạn. Chủ không gian làm việc kiểm soát ai thuộc không gian đó.",
        ],
      },
      {
        id: "ai",
        title: "Tính năng AI",
        paragraphs: [
          "Gia sư AI và tác nhân bị tắt trong bản triển khai ra mắt. Khi được bật, câu trả lời do nhà cung cấp mô hình tạo ra và có thể sai. Không dựa vào chúng cho lời khuyên pháp lý, y tế, tài chính hoặc an toàn. Nếu bạn kết nối khóa nhà cung cấp của riêng mình, việc bạn sử dụng nhà cung cấp đó cũng tuân theo điều khoản của nhà cung cấp đó.",
        ],
      },
      {
        id: "availability",
        title: "Tính khả dụng và thay đổi",
        paragraphs: [
          "Dịch vụ được cung cấp nguyên trạng trong giai đoạn ra mắt. Chúng tôi có thể thay đổi, tạm dừng hoặc rút bỏ tính năng, và chúng tôi cố gắng thông báo về những thay đổi ảnh hưởng đáng kể đến việc sử dụng của bạn. Chúng tôi không hứa về tính khả dụng liên tục.",
        ],
      },
      {
        id: "liability",
        title: "Tuyên bố từ chối và trách nhiệm",
        paragraphs: [
          "Trong phạm vi pháp luật cho phép, dịch vụ được cung cấp không kèm bảo đảm, và tổng trách nhiệm của chúng tôi được giới hạn ở tổng số tiền bạn đã trả cho chúng tôi trong mười hai tháng trước khi phát sinh khiếu nại. Không nội dung nào ở đây giới hạn trách nhiệm không thể giới hạn theo pháp luật, và không nội dung nào loại bỏ quyền của bạn với tư cách người tiêu dùng.",
        ],
      },
      {
        id: "notices",
        title: "Thông báo nguồn mở",
        paragraphs: [
          "Dịch vụ chạy phần mềm nguồn mở. Ứng dụng này theo giấy phép Apache-2.0. Một số thành phần giữ giấy phép riêng, trong đó có hai thành phần theo AGPL-3.0: PyMuPDF, được dịch vụ dùng để đọc và kết xuất PDF, và MinIO, kho đối tượng, được xây dựng không sửa đổi từ bản phát hành upstream đã ghim. Mọi thành phần và giấy phép của nó được liệt kê trên trang thông báo nguồn mở (/licenses), nơi liên kết tới mã nguồn upstream của từng thành phần. Không nội dung nào trong các điều khoản này hạn chế quyền bạn có theo các giấy phép đó.",
        ],
      },
      {
        id: "termination",
        title: "Chấm dứt thỏa thuận",
        paragraphs: [
          "Bạn có thể ngừng sử dụng dịch vụ và xóa tài khoản bất cứ lúc nào. Chúng tôi có thể tạm ngưng hoặc chấm dứt quyền truy cập nếu có vi phạm nghiêm trọng các điều khoản này, kèm thông báo khi thực tế cho phép.",
        ],
      },
      {
        id: "law",
        title: "Luật áp dụng",
        paragraphs: [
          "Các điều khoản này được điều chỉnh bởi pháp luật Viet Nam, và tranh chấp thuộc thẩm quyền của tòa án tại Ho Chi Minh City, Viet Nam.",
        ],
      },
      {
        id: "changes",
        title: "Thay đổi các điều khoản này",
        paragraphs: [
          "Chúng tôi có thể cập nhật các điều khoản này khi dịch vụ phát triển. Chúng tôi đăng phiên bản mới trên trang này và, với các thay đổi quan trọng, thông báo cho bạn trong sản phẩm hoặc qua email trước khi chúng có hiệu lực. Việc tiếp tục sử dụng dịch vụ sau thay đổi đồng nghĩa với việc chấp nhận các điều khoản đã cập nhật.",
        ],
      },
      {
        id: "contact",
        title: "Liên hệ",
        paragraphs: [`Câu hỏi về các điều khoản này: ${LEGAL_CONTACT_EMAIL}.`],
      },
    ],
  },
};
